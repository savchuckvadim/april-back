import {
    stitchConversation,
    type ConversationBlock,
    type ConversationRecordPlacement,
} from '@lib/call-lib';
import { withoutSpeakerLabels } from '../../speaker-labels/speaker-labels-row.util';
import { recordSourceOf, singleSourceOf } from '../conversation-source.util';
import {
    DOMAIN,
    MODE_ON,
    chainRows,
    makeConversationService,
    makeRow,
    segmentsOf,
    spyOnServiceLog,
} from './conversation-source.fixture';

/**
 * ConversationSourceService.restore — повторные разборы (догон, переразбор,
 * предпросмотр): состав разговора уже сохранён, к модели и настройке режима
 * сервис не обращается.
 */

/** Место записи в сохранённом блоке: важны только порядок и номер. */
const placement = (
    order: number,
    transcriptionId: number,
): ConversationRecordPlacement => ({
    order,
    transcriptionId,
    activityId: `act-${transcriptionId}`,
    offsetSec: 0,
    durationSec: 60,
    gapSec: order === 1 ? null : 60,
});

const blockOf = (...recordIds: number[]): ConversationBlock => ({
    records: recordIds.map((id, index) => placement(index + 1, id)),
});

describe('ConversationSourceService.restore', () => {
    beforeEach(() => {
        spyOnServiceLog();
    });
    afterEach(() => jest.restoreAllMocks());

    it('блока нет — одиночный источник, ни хранилища, ни модели, ни настроек', async () => {
        const row = makeRow(5, { segments: segmentsOf('Здравствуйте') });
        const { service, reader, findPipelineById, calls } =
            makeConversationService({ rows: [row], settings: MODE_ON });

        const source = await service.restore(row, null);

        expect(source).toEqual(singleSourceOf(row));
        expect(source.conversation).toBeNull();
        expect(findPipelineById).not.toHaveBeenCalled();
        expect(reader.getMany).not.toHaveBeenCalled();
        expect(calls).toHaveLength(0);
    });

    it('блок из двух записей — склейка по сохранённому составу, модель не нужна', async () => {
        const rows = chainRows(2);
        const {
            service,
            reader,
            findPipelineById,
            findConversationCandidates,
            calls,
        } = makeConversationService({ rows });

        const source = await service.restore(rows[1], blockOf(1, 2));

        const expected = stitchConversation(rows.map(recordSourceOf));
        expect(source.conversation).toEqual(expected);
        expect(source.transcript).toBe(expected.text);
        expect(source.durationSec).toBe(expected.durationSec);
        expect(
            source.conversation?.records.map(r => r.transcriptionId),
        ).toEqual([1, 2]);
        // Сама строка не перечитывается; чужие записи — по разу.
        expect(findPipelineById.mock.calls.map(([id]) => id)).toEqual(['1']);
        expect(findConversationCandidates).not.toHaveBeenCalled();
        expect(reader.getMany).not.toHaveBeenCalled();
        expect(calls).toHaveLength(0);
    });

    it('записи блока идут по порядку order, как бы их ни сохранили', async () => {
        const rows = chainRows(3);
        const { service } = makeConversationService({ rows });
        const shuffled: ConversationBlock = {
            records: [placement(3, 3), placement(1, 1), placement(2, 2)],
        };

        const source = await service.restore(rows[2], shuffled);

        expect(
            source.conversation?.records.map(r => r.transcriptionId),
        ).toEqual([1, 2, 3]);
    });

    it('сегменты всех записей есть — у склейки метки времени на общей оси', async () => {
        const rows = chainRows(2).map(row => ({
            ...row,
            segments: segmentsOf(row.text as string),
        }));
        const { service } = makeConversationService({ rows });

        const source = await service.restore(rows[1], blockOf(1, 2));

        expect(source.segments).not.toBeNull();
        expect(source.segments).toHaveLength(4);
        expect(source.transcript).toContain(
            '[01:00] Менеджер: Запись №2 говорит.',
        );
    });

    it('запись блока не нашлась — одиночный источник и предупреждение', async () => {
        const log = spyOnServiceLog();
        const rows = chainRows(2);
        const { service } = makeConversationService({
            rows,
            store: { unreadable: [1] },
        });

        const source = await service.restore(rows[1], blockOf(1, 2));

        expect(source).toEqual(singleSourceOf(rows[1]));
        expect(log.warn).toHaveBeenCalledWith(
            expect.stringContaining('не найдены или пусты'),
        );
    });

    it('у записи блока пустой текст — одиночный источник и предупреждение', async () => {
        const log = spyOnServiceLog();
        const rows = chainRows(2);
        rows[0] = { ...rows[0], text: '' };
        const { service } = makeConversationService({ rows });

        const source = await service.restore(rows[1], blockOf(1, 2));

        expect(source.conversation).toBeNull();
        expect(source.transcript).toBe(singleSourceOf(rows[1]).transcript);
        expect(log.warn).toHaveBeenCalledTimes(1);
    });

    it('самой записи нет в составе блока — одиночный источник и предупреждение', async () => {
        const log = spyOnServiceLog();
        const rows = chainRows(3);
        const { service, findPipelineById } = makeConversationService({ rows });

        const source = await service.restore(rows[2], blockOf(1, 2));

        expect(source).toEqual(singleSourceOf(rows[2]));
        expect(findPipelineById).not.toHaveBeenCalled();
        expect(log.warn).toHaveBeenCalledWith(
            expect.stringContaining('нет в сохранённом составе'),
        );
    });

    it('сбой хранилища (не «не найдено») пробрасывается вызывающему', async () => {
        const rows = chainRows(2);
        const { service, findPipelineById } = makeConversationService({ rows });
        findPipelineById.mockRejectedValueOnce(new Error('база недоступна'));

        await expect(service.restore(rows[1], blockOf(1, 2))).rejects.toThrow(
            'база недоступна',
        );
    });

    it('состав, найденный resolve, восстанавливается тем же источником', async () => {
        const rows = chainRows(3).map(row => ({
            ...row,
            segments: segmentsOf(row.text as string),
        }));
        const { service } = makeConversationService({
            rows,
            settings: MODE_ON,
        });
        const found = await service.resolve(DOMAIN, 1);
        const main = found?.rows[found.rows.length - 1];
        const records = found?.source.conversation?.records;
        expect(main).toBeDefined();
        expect(records).toBeDefined();

        // Первичный разбор склеивает записи без подписей говорящих —
        // восстановление в том же виде даёт тот же источник.
        const restored = await service.restore(
            main as NonNullable<typeof main>,
            { records: records as ConversationRecordPlacement[] },
            { prepareRow: row => Promise.resolve(withoutSpeakerLabels(row)) },
        );

        expect(restored).toEqual(found?.source);
    });
});
