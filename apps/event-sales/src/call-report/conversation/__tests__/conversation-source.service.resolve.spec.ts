import {
    CALL_CONTINUATION_PROMPT,
    CALL_CONTINUATION_SCHEMA_NAME,
} from '../../contracts/call-continuation.contract';
import { confirmedPairs, verdict } from './conversation-model.fixture';
import {
    DOMAIN,
    MODE_ON,
    chainRows,
    makeConversationService,
    segmentsOf,
    spyOnServiceLog,
} from './conversation-source.fixture';

/**
 * ConversationSourceService.resolve — ответы модели по соседним записям:
 * порядок проверки пар, главная запись, расход, журнал. Хранилище, шлюз и
 * Redis подставные.
 */

const ids = (rows: { id: string }[] | undefined) => rows?.map(row => row.id);

describe('ConversationSourceService.resolve — ответы модели', () => {
    beforeEach(() => {
        spyOnServiceLog();
    });
    afterEach(() => jest.restoreAllMocks());

    it('две записи, модель «да», якорь — вторая: разговор, главная — вторая', async () => {
        const { service } = makeConversationService({
            rows: chainRows(2),
            settings: MODE_ON,
        });

        const found = await service.resolve(DOMAIN, 2);

        expect(ids(found?.rows)).toEqual(['1', '2']);
        expect(found?.mainId).toBe(2);
        expect(found?.anchorIsMain).toBe(true);
        expect(found?.source.conversation?.records.map(r => r.order)).toEqual([
            1, 2,
        ]);
    });

    it('две записи, модель «да», якорь — первая: главная — вторая, якорь не главный', async () => {
        const { service } = makeConversationService({
            rows: chainRows(2),
            settings: MODE_ON,
        });

        const found = await service.resolve(DOMAIN, 1);

        expect(ids(found?.rows)).toEqual(['1', '2']);
        expect(found?.mainId).toBe(2);
        expect(found?.anchorIsMain).toBe(false);
    });

    it('модель «нет» — null; «да», но low — тоже null', async () => {
        const no = makeConversationService({
            rows: chainRows(2),
            settings: MODE_ON,
            handler: () => verdict(false),
        });
        const low = makeConversationService({
            rows: chainRows(2),
            settings: MODE_ON,
            handler: () => verdict(true, 'low'),
        });

        await expect(no.service.resolve(DOMAIN, 2)).resolves.toBeNull();
        await expect(low.service.resolve(DOMAIN, 2)).resolves.toBeNull();
        expect(no.calls).toHaveLength(1);
        expect(low.calls).toHaveLength(1);
    });

    it('три записи, связь «вторая–третья» не подтверждена, якорь — первая: разговор из двух', async () => {
        const { service, calls } = makeConversationService({
            rows: chainRows(3),
            settings: MODE_ON,
            handler: confirmedPairs(['1-2']),
        });

        const found = await service.resolve(DOMAIN, 1);

        expect(ids(found?.rows)).toEqual(['1', '2']);
        expect(found?.mainId).toBe(2);
        expect(found?.anchorIsMain).toBe(false);
        expect(calls).toHaveLength(2);
    });

    it('те же три записи, якорь — третья: разговора нет, дальше не спрашиваем', async () => {
        const { service, calls } = makeConversationService({
            rows: chainRows(3),
            settings: MODE_ON,
            handler: confirmedPairs(['1-2']),
        });

        await expect(service.resolve(DOMAIN, 3)).resolves.toBeNull();

        // Пара «вторая–третья» «нет» — пару «первая–вторая» уже не проверяем.
        expect(calls).toHaveLength(1);
    });

    it('якорь посередине, обе связи «да»: пары идут сначала назад, потом вперёд', async () => {
        const { service, calls } = makeConversationService({
            rows: chainRows(3),
            settings: MODE_ON,
        });

        const found = await service.resolve(DOMAIN, 2);

        expect(ids(found?.rows)).toEqual(['1', '2', '3']);
        expect(found?.mainId).toBe(3);
        expect(found?.anchorIsMain).toBe(false);
        expect(calls.map(call => call.user.match(/№(\d+)/)?.[1])).toEqual([
            '1',
            '2',
        ]);
    });

    it('якорь посередине, назад «нет», вперёд «да»: разговор из якоря и следующей', async () => {
        const { service, calls } = makeConversationService({
            rows: chainRows(3),
            settings: MODE_ON,
            handler: confirmedPairs(['2-3']),
        });

        const found = await service.resolve(DOMAIN, 2);

        expect(ids(found?.rows)).toEqual(['2', '3']);
        expect(calls).toHaveLength(2);
    });

    it('запрос к модели: задание, схема, домен и откладывание тревоги', async () => {
        const { service, calls, gateway } = makeConversationService({
            rows: chainRows(2),
            settings: MODE_ON,
        });

        await service.resolve(DOMAIN, 2);

        expect(calls).toHaveLength(1);
        expect(calls[0].system).toBe(CALL_CONTINUATION_PROMPT);
        expect(calls[0].schemaName).toBe(CALL_CONTINUATION_SCHEMA_NAME);
        expect(calls[0].domain).toBe(DOMAIN);
        expect(calls[0].options).toEqual({ deferExhaustedAlert: true });
        expect(gateway.reportExhausted).not.toHaveBeenCalled();
    });

    it('в запросе — конец первой записи, начало второй и пауза между ними', async () => {
        const { service, calls } = makeConversationService({
            rows: chainRows(2),
            settings: MODE_ON,
        });

        await service.resolve(DOMAIN, 2);

        expect(calls[0].user).toContain('Запись №1 говорит.');
        expect(calls[0].user).toContain('Запись №2 говорит.');
        expect(calls[0].user).toContain('ЧЕРЕЗ 1 МИН ПОСЛЕ КОНЦА ПЕРВОЙ');
    });

    it('текст записи для проверки — расшифровка с метками времени, как у одиночной записи', async () => {
        const rows = chainRows(2).map(row => ({
            ...row,
            segments: segmentsOf(row.text as string),
        }));
        const { service, calls } = makeConversationService({
            rows,
            settings: MODE_ON,
        });

        await service.resolve(DOMAIN, 2);

        // Первичный разбор идёт без подписей говорящих, даже сохранённых
        // (разметка — у глубокого разбора, после гейтов).
        expect(calls[0].user).toContain('[00:00] Запись №1 говорит.');
        expect(calls[0].user).toContain('[00:25] Слушаю вас');
        expect(calls[0].user).not.toMatch(/Менеджер|Клиент/);
    });

    it('расход: по ответу модели на каждую проверенную пару', async () => {
        const { service } = makeConversationService({
            rows: chainRows(3),
            settings: MODE_ON,
        });

        const found = await service.resolve(DOMAIN, 2);

        expect(found?.completions).toHaveLength(2);
        expect(found?.completions[0]).toMatchObject({
            usage: { totalTokens: 120 },
            provider: 'vibecode',
        });
    });

    it('в журнал — одна строка на найденный разговор: домен, записи, паузы, проверки', async () => {
        const log = spyOnServiceLog();
        const { service } = makeConversationService({
            rows: chainRows(3),
            settings: MODE_ON,
        });

        await service.resolve(DOMAIN, 2);

        const lines = log.log.mock.calls
            .map(([line]) => String(line))
            .filter(line => line.includes('Разговор из нескольких записей'));
        expect(lines).toEqual([
            `Разговор из нескольких записей (${DOMAIN}): записи 1, 2, 3; паузы 60 с, 60 с; проверок у модели 2, из кэша 0`,
        ]);
    });
});
