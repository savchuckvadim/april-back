import { verdict } from './conversation-model.fixture';
import {
    DOMAIN,
    MODE_ON,
    at,
    makeConversationService,
    makeRow,
    otherEntityMode,
    spyOnServiceLog,
} from './conversation-source.fixture';

/**
 * ConversationSourceService.resolve — перезвон из другой карточки CRM
 * (контакт вместо сделки) по режиму CALL_CONVERSATION_OTHER_ENTITY_MODE:
 * `off` (по умолчанию) — такие записи не ищутся; `shadow` — проверяются для
 * журнала, не склеиваются; `on` — склеиваются при уверенном «да» модели.
 * Хранилище, шлюз и Redis подставные.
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

describe('перезвон из другой карточки: режим off (по умолчанию) — как раньше', () => {
    beforeEach(() => {
        spyOnServiceLog();
    });
    afterEach(() => jest.restoreAllMocks());

    it('запись другой карточки через 2 минуты — не кандидат, модель не спрашивается', async () => {
        for (const settings of [MODE_ON, otherEntityMode('off')]) {
            const { service, calls } = makeConversationService({
                rows: contactCallback(2),
                settings,
            });

            await expect(service.resolve(DOMAIN, 2)).resolves.toBeNull();
            expect(calls).toHaveLength(0);
        }
    });
});

describe('перезвон из другой карточки: режим on', () => {
    beforeEach(() => {
        spyOnServiceLog();
    });
    afterEach(() => jest.restoreAllMocks());

    it('через 9 минут: модель спрошена, «да» — разговор, главная — поздняя запись', async () => {
        const { service, calls } = makeConversationService({
            rows: contactCallback(9),
            settings: otherEntityMode('on'),
        });

        const found = await service.resolve(DOMAIN, 1);

        expect(calls).toHaveLength(1);
        expect(ids(found?.rows)).toEqual(['1', '2']);
        expect(found?.mainId).toBe(2);
        expect(found?.anchorIsMain).toBe(false);
    });

    it('модели сказано, что карточки разные, и названы обе (с названием, если оно записано)', async () => {
        const { service, calls } = makeConversationService({
            rows: contactCallback(3),
            settings: otherEntityMode('on'),
            store: { entityNames: { 1: 'ООО Ромашка' } },
        });

        await service.resolve(DOMAIN, 2);

        expect(
            calls[0].user.startsWith(
                'ЗАПИСИ ПРИВЯЗАНЫ К РАЗНЫМ КАРТОЧКАМ CRM: первая — сделка «ООО Ромашка», вторая — контакт.\n\nКОНЕЦ ПЕРВОЙ ЗАПИСИ:',
            ),
        ).toBe(true);
    });

    it('записи одной карточки — во входе сказано, что карточка одна и та же (и в режиме off)', async () => {
        for (const settings of [otherEntityMode('on'), MODE_ON]) {
            const { service, calls } = makeConversationService({
                rows: [
                    makeRow(1),
                    makeRow(2, { callStartedAt: afterMinutes(2) }),
                ],
                settings,
            });

            await service.resolve(DOMAIN, 2);

            expect(
                calls[0].user.startsWith(
                    'ЗАПИСИ ПРИВЯЗАНЫ К ОДНОЙ И ТОЙ ЖЕ КАРТОЧКЕ CRM: сделка.\n\nКОНЕЦ ПЕРВОЙ ЗАПИСИ:',
                ),
            ).toBe(true);
        }
    });

    it('через 11 минут — не кандидат: к модели не обращаемся', async () => {
        const { service, calls } = makeConversationService({
            rows: contactCallback(11),
            settings: otherEntityMode('on'),
        });

        await expect(service.resolve(DOMAIN, 2)).resolves.toBeNull();
        expect(calls).toHaveLength(0);
    });

    it('модель «нет» — записи остаются раздельными', async () => {
        const { service, calls } = makeConversationService({
            rows: contactCallback(9),
            settings: otherEntityMode('on'),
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
            settings: otherEntityMode('on'),
        });

        await expect(service.resolve(DOMAIN, 1)).resolves.toBeNull();
        expect(calls).toHaveLength(0);
    });

    it('настроенная пауза для другой карточки действует (3 минуты: через 4 — не кандидат)', async () => {
        const { service, calls } = makeConversationService({
            rows: contactCallback(4),
            settings: {
                ...otherEntityMode('on'),
                CALL_CONVERSATION_OTHER_ENTITY_WINDOW_MIN: '3',
            },
        });

        await expect(service.resolve(DOMAIN, 2)).resolves.toBeNull();
        expect(calls).toHaveLength(0);
    });

    it('сделка — контакт — сделка: от любой записи тот же состав', async () => {
        // Сделка 0–5 мин, контакт 7–12, снова сделка с 24-й (в окне своей сделки).
        const rows = [
            makeRow(1, { durationSec: '300' }),
            makeRow(2, {
                entityType: 'contact',
                entityId: '55',
                callStartedAt: at(420),
                durationSec: '300',
            }),
            makeRow(3, { callStartedAt: at(1440), durationSec: '300' }),
        ];
        const found = await Promise.all(
            [1, 2, 3].map(anchor =>
                makeConversationService({
                    rows,
                    settings: otherEntityMode('on'),
                }).service.resolve(DOMAIN, anchor),
            ),
        );

        expect(found.map(item => ids(item?.rows))).toEqual([
            ['1', '3'],
            undefined,
            ['1', '3'],
        ]);
    });
});

describe('перезвон из другой карточки: режим shadow', () => {
    let log: ReturnType<typeof spyOnServiceLog>;
    beforeEach(() => {
        log = spyOnServiceLog();
    });
    afterEach(() => jest.restoreAllMocks());

    it('пара проверена моделью, в журнал — «была бы склейка: да», но записи не склеены', async () => {
        const { service, calls } = makeConversationService({
            rows: contactCallback(3),
            settings: otherEntityMode('shadow'),
        });

        await expect(service.resolve(DOMAIN, 2)).resolves.toBeNull();

        expect(calls).toHaveLength(1);
        expect(conversationLines(log)).toContain(
            `Разговор из нескольких записей (${DOMAIN}), теневая проверка записей 1 и 2; разные карточки CRM (deal:9001 и contact:55): ответ «да», уверенность high — была бы склейка: да; записи не склеиваются`,
        );
    });

    it('«нет» — «была бы склейка: нет»', async () => {
        const { service } = makeConversationService({
            rows: contactCallback(3),
            settings: otherEntityMode('shadow'),
            handler: () => verdict(false),
        });

        await service.resolve(DOMAIN, 1);

        expect(conversationLines(log).join('\n')).toContain(
            'ответ «нет», уверенность high — была бы склейка: нет',
        );
    });

    it('своя карточка склеивается как обычно; запись другой карточки в разговор не входит', async () => {
        const rows = [
            makeRow(1),
            makeRow(2, { callStartedAt: afterMinutes(2) }),
            makeRow(3, {
                entityType: 'contact',
                entityId: '55',
                callStartedAt: at(180 + 60 + 120),
            }),
        ];
        const { service, calls } = makeConversationService({
            rows,
            settings: otherEntityMode('shadow'),
        });

        const found = await service.resolve(DOMAIN, 2);

        expect(ids(found?.rows)).toEqual(['1', '2']);
        // Пара своей карточки и теневая пара с контактом.
        expect(calls).toHaveLength(2);
        // В расход разбора — только пара своей карточки; тень — строкой журнала.
        expect(found?.completions).toHaveLength(1);
        expect(conversationLines(log)).toContain(
            `Разговор из нескольких записей (${DOMAIN}), запись 2: теневые проверки, в расход разбора не входят; проверок у модели 1, из кэша 0, токенов 120`,
        );
        expect(conversationLines(log)).toContain(
            `Разговор из нескольких записей (${DOMAIN}): записи 1, 2; паузы 120 с; проверок у модели 1, из кэша 0`,
        );
    });
});

describe('журнал проверки пары', () => {
    let log: ReturnType<typeof spyOnServiceLog>;
    beforeEach(() => {
        log = spyOnServiceLog();
    });
    afterEach(() => jest.restoreAllMocks());

    it('пояснение модели в журнал не попадает, даже с именами и репликами', async () => {
        const { service } = makeConversationService({
            rows: [makeRow(1), makeRow(2, { callStartedAt: afterMinutes(2) })],
            settings: MODE_ON,
            handler: () => ({
                continuation: false,
                confidence: 'high',
                reason: 'Иван Петров из ООО «Ромашка» сказал «до свидания»',
            }),
        });

        await service.resolve(DOMAIN, 2);

        const lines = conversationLines(log);
        expect(lines).toContain(
            `Разговор из нескольких записей (${DOMAIN}), проверка записей 1 и 2: ответ «нет», уверенность high — записи считаются отдельными разговорами`,
        );
        expect(lines.join('\n')).not.toMatch(/Иван|Ромашка|до свидания/);
    });

    it('склейки не вышло — строка о расходе: проверки и токены', async () => {
        const { service } = makeConversationService({
            rows: [makeRow(1), makeRow(2, { callStartedAt: afterMinutes(2) })],
            settings: MODE_ON,
            handler: () => verdict(false),
        });

        await service.resolve(DOMAIN, 2);

        expect(conversationLines(log)).toContain(
            `Разговор из нескольких записей (${DOMAIN}), запись 2: склейки нет; проверок у модели 1, из кэша 0, токенов 120`,
        );
    });

    it('склейка той же карточки — строки о паре и о расходе нет, только о разговоре', async () => {
        const { service } = makeConversationService({
            rows: [makeRow(1), makeRow(2, { callStartedAt: afterMinutes(2) })],
            settings: MODE_ON,
        });

        await service.resolve(DOMAIN, 2);

        expect(conversationLines(log)).toEqual([
            `Разговор из нескольких записей (${DOMAIN}): записи 1, 2; паузы 120 с; проверок у модели 1, из кэша 0`,
        ]);
    });

    it('сцепка с другой карточкой длиннее пяти — запасная цепочка своей сделки, строки «не разговор» нет', async () => {
        const rows = [
            ...[0, 300, 600, 900].map((sec, index) =>
                makeRow(index + 1, { callStartedAt: at(sec) }),
            ),
            makeRow(5, {
                entityType: 'contact',
                entityId: '55',
                callStartedAt: at(1020),
            }),
            makeRow(6, {
                entityType: 'contact',
                entityId: '55',
                callStartedAt: at(1140),
            }),
        ];
        const { service } = makeConversationService({
            rows,
            settings: otherEntityMode('on'),
        });

        const found = await service.resolve(DOMAIN, 1);

        expect(ids(found?.rows)).toEqual(['1', '2', '3', '4']);
        expect(conversationLines(log).join('\n')).not.toContain(
            'записей подряд',
        );
    });

    it('пара разных карточек в режиме on — строка с пометкой и при «да»', async () => {
        const { service } = makeConversationService({
            rows: contactCallback(3),
            settings: otherEntityMode('on'),
        });

        await service.resolve(DOMAIN, 2);

        expect(conversationLines(log)).toContain(
            `Разговор из нескольких записей (${DOMAIN}), проверка записей 1 и 2: ответ «да», уверенность high — записи склеиваются; разные карточки CRM (deal:9001 и contact:55)`,
        );
    });
});
