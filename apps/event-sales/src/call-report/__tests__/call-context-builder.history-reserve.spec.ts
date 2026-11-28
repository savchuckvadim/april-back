import { CALL_HISTORY_LOOKUP_LIMIT } from '../services/call-context-history.const';
import {
    currentRow,
    makeBuilder,
} from './call-context-builder.history.fixture';
import {
    analysisRecord,
    fullAnalysis,
    markerRecord,
    previousRow,
    resetRecordIds,
} from './call-context-history.fixture';

/**
 * Паспорт: у истории — номера расшифровок, а из той же выборки в паспорте
 * лежит запас (поле historyReserve), который в промпт не идёт.
 */

const previous = Array.from({ length: CALL_HISTORY_LOOKUP_LIMIT }, (_, index) =>
    previousRow(String(100 - index)),
);
const analyses = previous.map(row =>
    analysisRecord(row.id, fullAnalysis({ summary: `Звонок ${row.id}` })),
);

describe('CallContextBuilderService: номера расшифровок и запас истории', () => {
    beforeEach(resetRecordIds);

    it('в истории — номера расшифровок, в запасе — следующие звонки выборки', async () => {
        const { service } = makeBuilder({ previous, records: analyses });

        const passport = await service.build(currentRow as never);

        expect(passport.history.map(item => item.transcriptionId)).toEqual([
            '100',
            '99',
            '98',
        ]);
        expect(
            passport.historyReserve?.map(item => item.transcriptionId),
        ).toEqual(['97', '96', '95', '94', '93']);
    });

    it('ранние записи разговоров, уже помеченные, не попадают и в запас', async () => {
        const { service } = makeBuilder({
            previous,
            records: [markerRecord('97'), ...analyses],
        });

        const passport = await service.build(currentRow as never);

        expect(
            passport.historyReserve?.map(item => item.transcriptionId),
        ).toEqual(['96', '95', '94', '93']);
    });

    it('звонков не больше трёх: поля запаса в паспорте нет', async () => {
        const { service } = makeBuilder({
            previous: previous.slice(0, 2),
            records: analyses,
        });

        const passport = await service.build(currentRow as never);

        expect(passport.history).toHaveLength(2);
        expect(passport).not.toHaveProperty('historyReserve');
    });

    it('запас не попадает в промпт: только три звонка истории', async () => {
        const { service } = makeBuilder({ previous, records: analyses });

        const passport = await service.build(currentRow as never);
        const bullets = service
            .renderForPrompt(passport)
            .split('\n')
            .filter(line => /^ {2}• \[/.test(line));

        expect(bullets).toHaveLength(3);
        expect(bullets.join('\n')).not.toContain('Звонок 97');
    });
});
