/**
 * Разговор из нескольких записей в счётчиках и отчётах: лёгкая выборка
 * call-lib отдаёт его ОДНИМ звонком с полной длительностью, поэтому порог
 * минимальной длительности его не отсекает, «без разбора» не растёт, а в
 * долях исходов он один. Строки собираются настоящей выборкой `loadLite`
 * (мок только у хранилищ), дальше их читают сами модули отчётов.
 */
import { CallReportAnalyticsDataService } from '@lib/call-lib/call-report-analytics/services/call-report-analytics-data.service';
import {
    hasCallDate,
    toPulseRow,
    type DatedLiteRow,
} from '../model/dated-lite-row';
import {
    buildManagerTypeMatrix,
    minDurationMapOf,
} from '../model/manager-type-matrix';
import { buildOwnerReportFacts } from '../model/owner-report/owner-report';
import type { OwnerReportPeriod } from '../model/owner-report/owner-report.types';
import { buildDigestMetrics } from '../model/period-digest/period-digest.metrics';
import { isAnalyzedCall } from '../model/pulse';
import { DEFAULT_WORK_CALENDAR } from '../model/workdays.util';

const DOMAIN = 'test.bitrix24.ru';
const QUERY = {
    domain: DOMAIN,
    from: '2026-11-01T00:00:00.000Z',
    to: '2026-11-30T23:59:59.000Z',
};
const PERIOD: OwnerReportPeriod = {
    kind: 'month',
    from: '2026-11-01',
    to: '2026-11-30',
    timeZone: 'Europe/Moscow',
    calendar: DEFAULT_WORK_CALENDAR,
};
/** Порог минимальной длительности: 5 минут для всех типов. */
const MIN_DURATION = minDurationMapOf(300);

const transcription = (id: string, durationSec: string, startedAt: string) => ({
    id,
    domain: DOMAIN,
    callStartedAt: new Date(startedAt),
    durationSec,
    entityType: 'deal',
    entityId: '1',
    userId: '7',
    createdAt: new Date(startedAt),
});

let recordId = 100;
const record = (
    transcriptionId: string,
    type: string,
    userResult: unknown,
) => ({
    id: String(recordId++),
    transcription_id: transcriptionId,
    type,
    status: 'done',
    result: '',
    user_result: userResult,
});

/** Разбор в разговорной форме: оценка, шаг, исход и (у главной) состав разговора. */
const analysis = (outcome: string, extra: Record<string, unknown> = {}) => ({
    callType: 'presentation',
    weightedScore: 64,
    nextStep: { set: true, date: '2026-11-20' },
    sections: [{ section: 'NEEDS', relevance: 80, score: 6 }],
    outcome,
    ...extra,
});

const placement = (
    order: number,
    transcriptionId: number,
    durationSec: number,
) => ({
    order,
    transcriptionId,
    activityId: null,
    offsetSec: 0,
    durationSec,
    gapSec: order === 1 ? null : 30,
});

/** Ранняя запись №1 (12 минут), главная №2 (2 минуты) и один обычный звонок №3. */
async function loadRows(): Promise<{
    rows: DatedLiteRow[];
    early: number;
    totalCalls: number;
}> {
    const service = new CallReportAnalyticsDataService(
        {
            findDoneInPeriodLite: jest
                .fn()
                .mockResolvedValue([
                    transcription('1', '720', '2026-11-10T10:00:00Z'),
                    transcription('2', '120', '2026-11-10T10:13:00Z'),
                    transcription('3', '600', '2026-11-11T09:00:00Z'),
                ]),
        } as never,
        {
            findByTranscriptionIds: jest.fn().mockResolvedValue([
                record('1', 'call-classify', { callType: 'presentation' }),
                record('1', 'conversation-record', {
                    mainTranscriptionId: 2,
                    order: 1,
                }),
                record(
                    '2',
                    'agent-analysis',
                    analysis('advanced', {
                        conversation: {
                            records: [
                                placement(1, 1, 720),
                                placement(2, 2, 120),
                            ],
                        },
                    }),
                ),
                record('3', 'agent-analysis', analysis('postponed')),
            ]),
        } as never,
    );
    const dataset = await service.loadLite(QUERY);
    return {
        rows: dataset.rows.filter(hasCallDate),
        early: dataset.earlyRecords?.length ?? 0,
        totalCalls: dataset.totalCalls,
    };
}

describe('разговор из двух записей (ранняя 12 минут, главная 2 минуты)', () => {
    it('выборка: один звонок на 14 минут, ранняя запись отдельно', async () => {
        const { rows, early, totalCalls } = await loadRows();

        expect(rows.map(row => row.transcriptionId)).toEqual(['2', '3']);
        expect(rows[0].durationSec).toBe(840);
        expect(rows[0].conversation).toEqual({
            records: 2,
            ownDurationSec: 120,
        });
        expect(early).toBe(1);
        expect(totalCalls).toBe(2);
    });

    it('матрица менеджер × тип: порог по типу не отсекает, «без разбора» не растёт', async () => {
        const { rows } = await loadRows();

        const matrix = buildManagerTypeMatrix(rows, {
            minDurationSecByType: MIN_DURATION,
        });

        expect(matrix.analyzed).toBe(2);
        expect(matrix.excluded.short).toBe(0);
        expect(matrix.excluded.noAnalysis).toBe(0);
    });

    it('без полной длительности главную запись отсёк бы порог (контрольный случай)', async () => {
        const { rows } = await loadRows();
        const ownDuration = rows.map(row =>
            row.conversation
                ? { ...row, durationSec: row.conversation.ownDurationSec }
                : row,
        );

        const matrix = buildManagerTypeMatrix(ownDuration, {
            minDurationSecByType: MIN_DURATION,
        });

        expect(matrix.excluded.short).toBe(1);
    });

    it('ранняя запись как обычная строка без разбора росла бы «без разбора» (контрольный случай)', async () => {
        const { rows } = await loadRows();
        const earlyAsCall: DatedLiteRow = {
            ...rows[0],
            transcriptionId: '1',
            durationSec: 720,
            analysisPresent: false,
            score: null,
        };

        const matrix = buildManagerTypeMatrix([...rows, earlyAsCall], {
            minDurationSecByType: MIN_DURATION,
        });

        expect(matrix.excluded.noAnalysis).toBe(1);
    });

    it('пульс: разговор — разобранный звонок', async () => {
        const { rows } = await loadRows();

        expect(
            rows.map(row => isAnalyzedCall(toPulseRow(row), MIN_DURATION)),
        ).toEqual([true, true]);
    });

    it('отчёт собственнику: «без разбора» и «короткие» не растут, в долях исходов он один', async () => {
        const { rows } = await loadRows();

        const facts = buildOwnerReportFacts(rows, PERIOD);

        expect(facts.coverage.calls).toBe(2);
        expect(facts.coverage.analyzed).toBe(2);
        expect(facts.coverage.noAnalysis).toBe(0);
        expect(facts.coverage.short).toBe(0);
        expect(facts.outcomes.byOutcome.advanced).toBe(1);
        expect(facts.outcomes.byOutcome.postponed).toBe(1);
        expect(facts.outcomes.unmarked).toBe(0);
    });

    it('итоги периода по менеджеру: записано и разобрано — два звонка', async () => {
        const { rows } = await loadRows();

        const metrics = buildDigestMetrics({
            rows,
            period: { from: '2026-11-09', to: '2026-11-15' },
            calendar: DEFAULT_WORK_CALENDAR,
            minDurationByType: MIN_DURATION,
            minN: 2,
            lowScoreCallMax: 4,
        });

        expect(metrics.recorded).toBe(2);
        expect(metrics.analyzed).toBe(2);
    });
});

describe('портал без разговоров', () => {
    it('строка и набор те же, новые поля пусты', async () => {
        const service = new CallReportAnalyticsDataService(
            {
                findDoneInPeriodLite: jest
                    .fn()
                    .mockResolvedValue([
                        transcription('9', '600', '2026-11-12T09:00:00Z'),
                    ]),
            } as never,
            {
                findByTranscriptionIds: jest
                    .fn()
                    .mockResolvedValue([
                        record('9', 'agent-analysis', analysis('advanced')),
                    ]),
            } as never,
        );

        const dataset = await service.loadLite(QUERY);

        expect(dataset.rows).toHaveLength(1);
        expect(dataset.rows[0].durationSec).toBe(600);
        expect(JSON.stringify(dataset.rows[0])).not.toContain('conversation');
        expect(dataset.earlyRecords).toEqual([]);
        expect(dataset.totalCalls).toBe(1);
    });
});
