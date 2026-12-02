import {
    DOMAIN,
    MODE_ON,
    SETTING_KEYS,
    at,
    chainRows,
    makeConversationService,
    makeRow,
    spyOnServiceLog,
} from './conversation-source.fixture';

/**
 * ConversationSourceService.resolve — когда склейки нет: выключенный режим,
 * якорь без менеджера, сделки или времени, соседей нет, сбои хранилища.
 * Хранилище, шлюз и Redis подставные.
 */

const ids = (rows: { id: string }[] | undefined) => rows?.map(row => row.id);

describe('ConversationSourceService.resolve — когда склейки нет', () => {
    beforeEach(() => {
        spyOnServiceLog();
    });
    afterEach(() => jest.restoreAllMocks());

    it('режим по умолчанию выключен: null, к хранилищу записей и шлюзу не обращается', async () => {
        const {
            service,
            reader,
            findPipelineById,
            findConversationCandidates,
            calls,
        } = makeConversationService({ rows: chainRows(2) });

        await expect(service.resolve(DOMAIN, 2)).resolves.toBeNull();

        expect(reader.getMany).toHaveBeenCalledTimes(1);
        expect(reader.getMany).toHaveBeenCalledWith(SETTING_KEYS);
        expect(findPipelineById).not.toHaveBeenCalled();
        expect(findConversationCandidates).not.toHaveBeenCalled();
        expect(calls).toHaveLength(0);
    });

    it('режим off явно — то же самое', async () => {
        const { service, findPipelineById, calls } = makeConversationService({
            rows: chainRows(2),
            settings: { CALL_CONVERSATION_MODE: 'off' },
        });

        await expect(service.resolve(DOMAIN, 2)).resolves.toBeNull();
        expect(findPipelineById).not.toHaveBeenCalled();
        expect(calls).toHaveLength(0);
    });

    it('мусор вместо режима — выключено', async () => {
        const { service, calls } = makeConversationService({
            rows: chainRows(2),
            settings: { CALL_CONVERSATION_MODE: 'включить' },
        });

        await expect(service.resolve(DOMAIN, 2)).resolves.toBeNull();
        expect(calls).toHaveLength(0);
    });

    it('настройки не прочитались — значения по умолчанию (режим выключен) и предупреждение', async () => {
        const log = spyOnServiceLog();
        const { service, calls } = makeConversationService({
            rows: chainRows(2),
            readerFails: true,
        });

        await expect(service.resolve(DOMAIN, 2)).resolves.toBeNull();

        expect(calls).toHaveLength(0);
        expect(log.warn).toHaveBeenCalledWith(
            expect.stringContaining('Настройки склейки записей не прочитаны'),
        );
    });

    it('записи-якоря нет в базе — null, соседей не ищем', async () => {
        const { service, findConversationCandidates, calls } =
            makeConversationService({ rows: chainRows(2), settings: MODE_ON });

        await expect(service.resolve(DOMAIN, 99)).resolves.toBeNull();

        expect(findConversationCandidates).not.toHaveBeenCalled();
        expect(calls).toHaveLength(0);
    });

    it.each([
        ['менеджера', { userId: null }],
        ['типа сущности CRM', { entityType: null }],
        ['номера сущности CRM', { entityId: null }],
        ['времени звонка', { callStartedAt: null }],
    ])('у якоря нет %s — null, соседей не ищем', async (_title, over) => {
        const rows = [makeRow(1), makeRow(2, over)];
        const { service, findConversationCandidates, calls } =
            makeConversationService({ rows, settings: MODE_ON });

        await expect(service.resolve(DOMAIN, 2)).resolves.toBeNull();

        expect(findConversationCandidates).not.toHaveBeenCalled();
        expect(calls).toHaveLength(0);
    });

    it('соседей нет — null без обращения к модели', async () => {
        const { service, calls } = makeConversationService({
            rows: chainRows(1),
            settings: MODE_ON,
        });

        await expect(service.resolve(DOMAIN, 1)).resolves.toBeNull();
        expect(calls).toHaveLength(0);
    });

    it('соседи чужого менеджера, другого портала, неготовые и чужой сделки дальше 10 минут не в счёт', async () => {
        // Первая запись кончается на 60-й секунде; запись другой сделки —
        // через 11 минут (в окне одной сущности, но не разных).
        const rows = [
            makeRow(1),
            makeRow(2, { userId: '18', callStartedAt: at(120) }),
            makeRow(3, { entityId: '9002', callStartedAt: at(60 + 660) }),
            makeRow(4, { domain: 'other.bitrix24.ru', callStartedAt: at(120) }),
            makeRow(5, { status: 'error', callStartedAt: at(120) }),
        ];
        const { service, calls } = makeConversationService({
            rows,
            settings: MODE_ON,
        });

        await expect(service.resolve(DOMAIN, 1)).resolves.toBeNull();
        expect(calls).toHaveLength(0);
    });

    it('сосед дальше окна от конца записи — не продолжение; окно берётся из настройки', async () => {
        // Первая запись кончается на 60-й секунде, вторая начинается на 660-й: пауза 10 минут.
        const rows = [makeRow(1), makeRow(2, { callStartedAt: at(660) })];
        const narrow = makeConversationService({
            rows,
            settings: { ...MODE_ON, CALL_CONVERSATION_WINDOW_MIN: '5' },
        });
        const wide = makeConversationService({
            rows,
            settings: { ...MODE_ON, CALL_CONVERSATION_WINDOW_MIN: '15' },
        });

        await expect(narrow.service.resolve(DOMAIN, 2)).resolves.toBeNull();
        expect(narrow.calls).toHaveLength(0);
        const found = await wide.service.resolve(DOMAIN, 2);
        expect(ids(found?.rows)).toEqual(['1', '2']);
        expect(wide.calls).toHaveLength(1);
    });

    it('больше пяти записей подряд — это не разговор: null и строка в журнал', async () => {
        const log = spyOnServiceLog();
        const { service, calls } = makeConversationService({
            rows: chainRows(6),
            settings: MODE_ON,
        });

        await expect(service.resolve(DOMAIN, 3)).resolves.toBeNull();

        expect(calls).toHaveLength(0);
        expect(log.log).toHaveBeenCalledWith(
            expect.stringContaining('6 записей подряд, больше 5'),
        );
    });

    it('пять записей подряд — ещё разговор', async () => {
        const { service } = makeConversationService({
            rows: chainRows(5),
            settings: MODE_ON,
        });

        const found = await service.resolve(DOMAIN, 5);

        expect(ids(found?.rows)).toEqual(['1', '2', '3', '4', '5']);
    });

    it('исключение хранилища при чтении якоря — null и предупреждение', async () => {
        const log = spyOnServiceLog();
        const { service, findPipelineById } = makeConversationService({
            rows: chainRows(2),
            settings: MODE_ON,
        });
        findPipelineById.mockRejectedValueOnce(new Error('база недоступна'));

        await expect(service.resolve(DOMAIN, 2)).resolves.toBeNull();

        expect(log.warn).toHaveBeenCalledWith(
            expect.stringContaining('сборка не удалась'),
        );
    });

    it('исключение хранилища при выборке соседей — null и предупреждение', async () => {
        const log = spyOnServiceLog();
        const { service, findConversationCandidates, calls } =
            makeConversationService({
                rows: chainRows(2),
                settings: MODE_ON,
            });
        findConversationCandidates.mockRejectedValueOnce(
            new Error('таймаут запроса'),
        );

        await expect(service.resolve(DOMAIN, 2)).resolves.toBeNull();

        expect(calls).toHaveLength(0);
        expect(log.warn).toHaveBeenCalledWith(
            expect.stringContaining('таймаут запроса'),
        );
    });
});
