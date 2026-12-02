import { fakeRedis, verdict } from './conversation-model.fixture';
import {
    DOMAIN,
    MODE_ON,
    at,
    makeConversationService,
    makeRow,
    spyOnServiceLog,
} from './conversation-source.fixture';

/**
 * ConversationSourceService.resolve — ослабленный ключ поиска: перезвон из
 * другой карточки CRM (контакт вместо сделки) встаёт в цепочку при паузе не
 * больше 10 минут, окончательно решает модель. Журнал: отказ и сбой проверки,
 * пометка «разные сущности». Хранилище, шлюз и Redis подставные.
 */

const ids = (rows: { id: string }[] | undefined) => rows?.map(row => row.id);

/** Первая запись (сделка) кончается на 60-й секунде; вторая — через `gapMin` минут. */
const afterMinutes = (gapMin: number): Date => at(60 + gapMin * 60);

/** Перезвон из карточки контакта через `gapMin` минут после конца первой записи. */
const contactCallback = (gapMin: number) => [
    makeRow(1),
    makeRow(2, {
        entityType: 'contact',
        entityId: '55',
        callStartedAt: afterMinutes(gapMin),
    }),
];

/** Строки журнала склейки (уровня log). */
const conversationLines = (log: ReturnType<typeof spyOnServiceLog>) =>
    log.log.mock.calls
        .map(([line]) => String(line))
        .filter(line => line.startsWith('Разговор из нескольких записей'));

describe('ConversationSourceService.resolve — записи разных сущностей CRM', () => {
    beforeEach(() => {
        spyOnServiceLog();
    });
    afterEach(() => jest.restoreAllMocks());

    it('перезвон из другой карточки через 9 минут: модель спрошена, «да» — разговор, главная — поздняя запись', async () => {
        const { service, calls } = makeConversationService({
            rows: contactCallback(9),
            settings: MODE_ON,
        });

        const found = await service.resolve(DOMAIN, 1);

        expect(calls).toHaveLength(1);
        expect(ids(found?.rows)).toEqual(['1', '2']);
        expect(found?.mainId).toBe(2);
        expect(found?.anchorIsMain).toBe(false);
        expect(found?.rows[1].entityType).toBe('contact');
    });

    it('через 11 минут — не кандидат: к модели не обращаемся', async () => {
        const { service, calls } = makeConversationService({
            rows: contactCallback(11),
            settings: MODE_ON,
        });

        await expect(service.resolve(DOMAIN, 2)).resolves.toBeNull();
        expect(calls).toHaveLength(0);
    });

    it('другая сущность через 9 минут, но модель «нет» — записи остаются раздельными', async () => {
        const { service, calls } = makeConversationService({
            rows: contactCallback(9),
            settings: MODE_ON,
            handler: () => verdict(false),
        });

        await expect(service.resolve(DOMAIN, 2)).resolves.toBeNull();
        expect(calls).toHaveLength(1);
    });

    it('другой менеджер — не кандидат ни по той же сущности, ни по другой', async () => {
        const rows = [
            makeRow(1),
            makeRow(2, { userId: '18', callStartedAt: afterMinutes(1) }),
            makeRow(3, {
                userId: '18',
                entityType: 'contact',
                entityId: '55',
                callStartedAt: afterMinutes(2),
            }),
        ];
        const { service, calls } = makeConversationService({
            rows,
            settings: MODE_ON,
        });

        await expect(service.resolve(DOMAIN, 1)).resolves.toBeNull();
        expect(calls).toHaveLength(0);
    });

    it('та же сущность — прежнее окно (25 минут склеиваются), другая сущность через 25 минут — нет', async () => {
        const same = makeConversationService({
            rows: [makeRow(1), makeRow(2, { callStartedAt: afterMinutes(25) })],
            settings: MODE_ON,
        });
        const other = makeConversationService({
            rows: contactCallback(25),
            settings: MODE_ON,
        });

        expect(ids((await same.service.resolve(DOMAIN, 2))?.rows)).toEqual([
            '1',
            '2',
        ]);
        await expect(other.service.resolve(DOMAIN, 2)).resolves.toBeNull();
        expect(other.calls).toHaveLength(0);
    });

    it('окно склейки уже 10 минут (настройка 5) — для другой сущности действует оно', async () => {
        const { service, calls } = makeConversationService({
            rows: contactCallback(7),
            settings: { ...MODE_ON, CALL_CONVERSATION_WINDOW_MIN: '5' },
        });

        await expect(service.resolve(DOMAIN, 2)).resolves.toBeNull();
        expect(calls).toHaveLength(0);
    });
});

describe('ConversationSourceService.resolve — журнал проверки пары', () => {
    let log: ReturnType<typeof spyOnServiceLog>;
    beforeEach(() => {
        log = spyOnServiceLog();
    });
    afterEach(() => jest.restoreAllMocks());

    it('отказ модели — строка уровня log: номера пары, ответ, уверенность, пояснение', async () => {
        const { service } = makeConversationService({
            rows: [makeRow(1), makeRow(2, { callStartedAt: afterMinutes(2) })],
            settings: MODE_ON,
            handler: () => verdict(false),
        });

        await service.resolve(DOMAIN, 2);

        expect(conversationLines(log)).toEqual([
            `Разговор из нескольких записей (${DOMAIN}), проверка записей 1 и 2: ответ «нет», уверенность high: по тексту видно — записи считаются отдельными разговорами`,
        ]);
        expect(log.warn).not.toHaveBeenCalled();
    });

    it('в строке нет текста разговора', async () => {
        const { service } = makeConversationService({
            rows: [makeRow(1), makeRow(2, { callStartedAt: afterMinutes(2) })],
            settings: MODE_ON,
            handler: () => verdict(true, 'low'),
        });

        await service.resolve(DOMAIN, 2);

        const [line] = conversationLines(log);
        expect(line).toContain('ответ «да», уверенность low');
        expect(line).not.toContain('говорит');
    });

    it('отказ из кэша — та же строка с пометкой «из кэша»', async () => {
        const { service } = makeConversationService({
            rows: [makeRow(1), makeRow(2, { callStartedAt: afterMinutes(2) })],
            settings: MODE_ON,
            redis: fakeRedis(),
            handler: () => verdict(false),
        });

        await service.resolve(DOMAIN, 2);
        await service.resolve(DOMAIN, 2);

        expect(conversationLines(log)[1]).toContain(
            'проверка записей 1 и 2 (из кэша): ответ «нет»',
        );
    });

    it('склейка той же сущности — строки о паре нет, только строка о разговоре', async () => {
        const { service } = makeConversationService({
            rows: [makeRow(1), makeRow(2, { callStartedAt: afterMinutes(2) })],
            settings: MODE_ON,
        });

        await service.resolve(DOMAIN, 2);

        expect(conversationLines(log)).toEqual([
            `Разговор из нескольких записей (${DOMAIN}): записи 1, 2; паузы 120 с; проверок у модели 1, из кэша 0`,
        ]);
    });

    it('пара разных сущностей — строка с пометкой и при «да», и при «нет»', async () => {
        const yes = makeConversationService({
            rows: contactCallback(3),
            settings: MODE_ON,
        });
        await yes.service.resolve(DOMAIN, 2);
        const no = makeConversationService({
            rows: contactCallback(3),
            settings: MODE_ON,
            handler: () => verdict(false),
        });
        await no.service.resolve(DOMAIN, 2);

        const marked = conversationLines(log).filter(line =>
            line.includes(
                'кандидат по ослабленному ключу — разные сущности CRM (deal:9001 и contact:55)',
            ),
        );
        expect(marked).toHaveLength(2);
        expect(marked[0]).toContain('— записи склеиваются;');
        expect(marked[1]).toContain(
            '— записи считаются отдельными разговорами;',
        );
    });
});
