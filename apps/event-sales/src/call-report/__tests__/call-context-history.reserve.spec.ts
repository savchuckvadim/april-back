import {
    CALL_HISTORY_LIMIT,
    CALL_HISTORY_LOOKUP_LIMIT,
} from '../services/call-context-history.const';
import {
    buildCallHistory,
    buildCallHistoryParts,
} from '../services/call-context-history.util';
import {
    analysisRecord,
    fullAnalysis,
    markerRecord,
    previousRow,
    resetRecordIds,
} from './call-context-history.fixture';

/**
 * История паспорта с номерами расшифровок и запасом: следующие прошлые звонки
 * той же выборки, из которых история добирается после отсева записей разговора.
 */

const rows = Array.from({ length: CALL_HISTORY_LOOKUP_LIMIT }, (_, index) =>
    previousRow(String(100 - index), `2026-08-0${8 - index}T09:00:00Z`),
);
const analyses = rows.map(row =>
    analysisRecord(row.id, fullAnalysis({ summary: `Звонок ${row.id}` })),
);
const resumes = (items: { resume: string | null }[]): (string | null)[] =>
    items.map(item => item.resume);

describe('buildCallHistoryParts: история с номерами и запас', () => {
    beforeEach(resetRecordIds);

    it('у каждого звонка есть номер его расшифровки', () => {
        const { history, reserve } = buildCallHistoryParts(rows, analyses);

        expect(
            [...history, ...reserve].map(item => item.transcriptionId),
        ).toEqual(rows.map(row => row.id));
    });

    it('в истории три самых свежих, в запасе — следующие из той же выборки', () => {
        const { history, reserve } = buildCallHistoryParts(rows, analyses);

        expect(history).toHaveLength(CALL_HISTORY_LIMIT);
        expect(resumes(history)).toEqual([
            'Звонок 100',
            'Звонок 99',
            'Звонок 98',
        ]);
        expect(resumes(reserve)).toEqual([
            'Звонок 97',
            'Звонок 96',
            'Звонок 95',
            'Звонок 94',
            'Звонок 93',
        ]);
    });

    it('ранние записи разговоров не попадают ни в историю, ни в запас', () => {
        const markers = ['100', '97'].map(id => markerRecord(id));

        const { history, reserve } = buildCallHistoryParts(rows, [
            ...markers,
            ...analyses,
        ]);

        expect(resumes(history)).toEqual([
            'Звонок 99',
            'Звонок 98',
            'Звонок 96',
        ]);
        expect(resumes(reserve)).toEqual([
            'Звонок 95',
            'Звонок 94',
            'Звонок 93',
        ]);
    });

    it('звонков не больше трёх — запас пуст', () => {
        const { history, reserve } = buildCallHistoryParts(
            rows.slice(0, 3),
            analyses,
        );

        expect(history).toHaveLength(3);
        expect(reserve).toEqual([]);
    });

    it('нет прошлых звонков — и история, и запас пусты', () => {
        expect(buildCallHistoryParts([], [])).toEqual({
            history: [],
            reserve: [],
        });
    });

    it('buildCallHistory отдаёт ту же историю без запаса', () => {
        expect(buildCallHistory(rows, analyses)).toEqual(
            buildCallHistoryParts(rows, analyses).history,
        );
    });
});
