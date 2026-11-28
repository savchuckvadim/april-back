import {
    DOMAIN,
    chainRows,
    makeConversationService,
    makeRow,
    segmentsOf,
    spyOnServiceLog,
} from './conversation-source.fixture';

/**
 * ConversationSourceService.resolveKnown — главная запись по подтверждённому
 * составу (его положила в задание ранняя запись): записи читаются и
 * склеиваются, к модели и к настройкам сервис не обращается. Что-то не так —
 * null, и вызывающий идёт обычным resolve.
 */

describe('ConversationSourceService.resolveKnown', () => {
    beforeEach(() => {
        spyOnServiceLog();
    });
    afterEach(() => jest.restoreAllMocks());

    it('три записи: разговор по составу, последняя — главная, модель не зовётся', async () => {
        const rows = chainRows(3);
        const { service, calls, reader, findConversationCandidates } =
            makeConversationService({ rows });

        const resolution = await service.resolveKnown(DOMAIN, [1, 2, 3]);

        expect(resolution?.mainId).toBe(3);
        expect(resolution?.anchorIsMain).toBe(true);
        expect(resolution?.rows.map(row => row.id)).toEqual(['1', '2', '3']);
        expect(resolution?.completions).toEqual([]);
        expect(resolution?.source.conversation?.records).toHaveLength(3);
        expect(resolution?.source.transcript).toContain('Запись №1 говорит.');
        expect(resolution?.source.transcript).toContain('Запись №3 говорит.');
        expect(calls).toHaveLength(0);
        expect(reader.getMany).not.toHaveBeenCalled();
        expect(findConversationCandidates).not.toHaveBeenCalled();
    });

    it('сегменты записей склеиваются на общую ось, длительность — сумма записей', async () => {
        const rows = chainRows(2).map(row => ({
            ...row,
            segments: segmentsOf(`Реплика записи ${row.id}`),
        }));
        const { service } = makeConversationService({ rows });

        const resolution = await service.resolveKnown(DOMAIN, [1, 2]);

        expect(resolution?.source.durationSec).toBe(120);
        expect(resolution?.source.segments).toHaveLength(4);
        expect(resolution?.source.segments?.[2].startSec).toBe(60);
    });

    it('в составе меньше двух записей или больше предела, повторы и не числа — null без чтения', async () => {
        const { service, findPipelineById } = makeConversationService({
            rows: chainRows(6),
        });

        for (const ids of [
            [],
            [1],
            [1, 2, 3, 4, 5, 6],
            [1, 1],
            [1, 2.5],
            [0, 1],
            [Number.NaN, 2],
        ]) {
            expect(await service.resolveKnown(DOMAIN, ids)).toBeNull();
        }
        expect(findPipelineById).not.toHaveBeenCalled();
    });

    it('записи нет в базе — null', async () => {
        const { service } = makeConversationService({
            rows: chainRows(2),
            store: { unreadable: [1] },
        });

        expect(await service.resolveKnown(DOMAIN, [1, 2])).toBeNull();
    });

    it('запись не готова (идёт распознавание) или пуста — null', async () => {
        const notDone = [makeRow(1), makeRow(2, { status: 'processing' })];
        const empty = [makeRow(1), makeRow(2, { text: '   ', segments: null })];

        expect(
            await makeConversationService({
                rows: notDone,
            }).service.resolveKnown(DOMAIN, [1, 2]),
        ).toBeNull();
        expect(
            await makeConversationService({ rows: empty }).service.resolveKnown(
                DOMAIN,
                [1, 2],
            ),
        ).toBeNull();
    });

    it('запись другого портала — null', async () => {
        const rows = [makeRow(1), makeRow(2, { domain: 'other.bitrix24.ru' })];
        const { service } = makeConversationService({ rows });

        expect(await service.resolveKnown(DOMAIN, [1, 2])).toBeNull();
    });

    it('сбой хранилища не бросается: null и предупреждение в журнале', async () => {
        const { service, findPipelineById } = makeConversationService({
            rows: chainRows(2),
        });
        findPipelineById.mockRejectedValue(new Error('база недоступна'));
        const log = spyOnServiceLog();

        expect(await service.resolveKnown(DOMAIN, [1, 2])).toBeNull();
        expect(log.warn).toHaveBeenCalledWith(
            expect.stringContaining('база недоступна'),
        );
    });
});
