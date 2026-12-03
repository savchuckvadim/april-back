import {
    DOMAIN,
    MODE_ON,
    T0,
    chainRows,
    makeConversationService,
    otherEntityMode,
    spyOnServiceLog,
} from './conversation-source.fixture';

/**
 * ConversationSourceService.resolve — запрос соседних записей и чтение
 * записей цепочки. Хранилище, шлюз и Redis подставные.
 */

const ids = (rows: { id: string }[] | undefined) => rows?.map(row => row.id);

describe('ConversationSourceService.resolve — запрос соседних записей', () => {
    beforeEach(() => {
        spyOnServiceLog();
    });
    afterEach(() => jest.restoreAllMocks());

    it('ищет в том же домене у того же менеджера по той же сделке в отрезке ± 12 часов', async () => {
        const { service, findConversationCandidates } = makeConversationService(
            {
                rows: chainRows(2),
                settings: MODE_ON,
            },
        );

        await service.resolve(DOMAIN, 1);

        expect(findConversationCandidates).toHaveBeenCalledTimes(1);
        expect(findConversationCandidates).toHaveBeenCalledWith(DOMAIN, {
            userId: '17',
            entity: { type: 'deal', id: '9001' },
            from: new Date(T0.getTime() - 12 * 3_600_000),
            to: new Date(T0.getTime() + 12 * 3_600_000),
        });
    });

    it('перезвон из другой карточки «on» — тот же один запрос, но по менеджеру без сущности', async () => {
        const { service, findConversationCandidates } = makeConversationService(
            {
                rows: chainRows(2),
                settings: otherEntityMode('on'),
            },
        );

        await service.resolve(DOMAIN, 1);

        expect(findConversationCandidates).toHaveBeenCalledTimes(1);
        expect(findConversationCandidates).toHaveBeenCalledWith(DOMAIN, {
            userId: '17',
            entity: null,
            from: new Date(T0.getTime() - 12 * 3_600_000),
            to: new Date(T0.getTime() + 12 * 3_600_000),
        });
    });

    it('теневой режим — запрос по сделке, как при off, и после него отдельный теневой по менеджеру', async () => {
        const { service, findConversationCandidates } = makeConversationService(
            {
                rows: chainRows(2),
                settings: otherEntityMode('shadow'),
            },
        );

        await service.resolve(DOMAIN, 1);
        await service.shadowsSettled();

        const range = {
            from: new Date(T0.getTime() - 12 * 3_600_000),
            to: new Date(T0.getTime() + 12 * 3_600_000),
        };
        expect(findConversationCandidates.mock.calls).toEqual([
            [
                DOMAIN,
                {
                    userId: '17',
                    entity: { type: 'deal', id: '9001' },
                    ...range,
                },
            ],
            [DOMAIN, { userId: '17', entity: null, ...range }],
        ]);
    });

    it('якорь читается один раз; записи цепочки — по разу каждая', async () => {
        const { service, findPipelineById } = makeConversationService({
            rows: chainRows(3),
            settings: MODE_ON,
        });

        await service.resolve(DOMAIN, 2);

        const read = findPipelineById.mock.calls.map(([id]) => id).sort();
        expect(read).toEqual(['1', '2', '3']);
    });

    it('запись цепочки не нашлась — цепочка рвётся на ней', async () => {
        const { service, calls } = makeConversationService({
            rows: chainRows(3),
            store: { unreadable: [3] },
            settings: MODE_ON,
        });

        const found = await service.resolve(DOMAIN, 1);

        // Третьей записи нет — спрашиваем только первую пару.
        expect(ids(found?.rows)).toEqual(['1', '2']);
        expect(calls).toHaveLength(1);
    });

    it('у соседней записи пустой текст — цепочка рвётся, к модели не обращаемся', async () => {
        const rows = chainRows(2);
        rows[1] = { ...rows[1], text: '' };
        const { service, calls } = makeConversationService({
            rows,
            settings: MODE_ON,
        });

        await expect(service.resolve(DOMAIN, 1)).resolves.toBeNull();
        expect(calls).toHaveLength(0);
    });

    it('у самого якоря пустой текст — null', async () => {
        const rows = chainRows(2);
        rows[0] = { ...rows[0], text: '' };
        const { service, calls } = makeConversationService({
            rows,
            settings: MODE_ON,
        });

        await expect(service.resolve(DOMAIN, 1)).resolves.toBeNull();
        expect(calls).toHaveLength(0);
    });

    it('запись цепочки не нашлась (NotFound) — это не сбой: предупреждения о сборке нет', async () => {
        const log = spyOnServiceLog();
        const { service } = makeConversationService({
            rows: chainRows(2),
            store: { unreadable: [2] },
            settings: MODE_ON,
        });

        await expect(service.resolve(DOMAIN, 1)).resolves.toBeNull();

        expect(log.warn).not.toHaveBeenCalledWith(
            expect.stringContaining('сборка не удалась'),
        );
    });
});
