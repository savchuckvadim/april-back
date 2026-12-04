import { REANALYSIS_PERIOD_SKIP_REASONS } from '@lib/sales-ai-analytics';
import { CALL_REPORT_PROMPT_VERSION } from '../contracts/call-report-versions.const';
import {
    liteRow,
    makeUseCase,
    NOW,
    OLD_VERSION,
    oldRecord,
    PERIOD,
} from './call-report-reanalyze.fixture';

/**
 * Режим периода после появления режима списка — без изменений: запись
 * статуса с прежним ключом и прежним набором причин, без полей списка;
 * новые записи без метки прогона; строки — выборкой периода, не по
 * номерам; неполный итог — как раньше. И обратная граница: переразбор по
 * списку сам не попадает в пары отчёта согласия версий периода — пара
 * берётся по его предшественнику.
 */
const LIST_KEY = 'list:3f9a1c0b7d2e';

/** Активная запись переразбора поверх записи `of` (текущая версия промпта). */
function rerunRecord(
    id: string,
    of: string,
    extra: Record<string, unknown> = {},
): Record<string, unknown> {
    const base = oldRecord(id, 't-1', CALL_REPORT_PROMPT_VERSION);
    return {
        ...base,
        provider: 'call-report-reanalyzer',
        user_result: { ...base.user_result, reanalysisOf: of, ...extra },
    };
}

describe('CallReportReanalyzeUseCase: режим периода не меняется', () => {
    it('статус — ключ периода, только причины периода, без ключа и номеров списка; записи без метки прогона', async () => {
        const { useCase, ofType, transcriptionStore } = makeUseCase({
            rows: [liteRow('t-1', '317'), liteRow('t-2', '317')],
            records: [oldRecord('1', 't-1', OLD_VERSION)],
        });

        await useCase.execute(PERIOD, NOW);

        expect(transcriptionStore.findPipelineById).not.toHaveBeenCalled();
        const [status] = ofType('call-report-reanalysis-run');
        expect(status.activity_id).toBe('2026-09-01..2026-09-30');
        const payload = status.user_result as Record<string, unknown>;
        expect(Object.keys(payload.skippedBy as object)).toEqual([
            ...REANALYSIS_PERIOD_SKIP_REASONS,
        ]);
        expect(payload).not.toHaveProperty('runKey');
        expect(payload).not.toHaveProperty('transcriptionIds');
        expect(payload).toMatchObject({
            from: '2026-09-01',
            to: '2026-09-30',
            userIds: [317],
        });
        const fresh = ofType('agent-analysis').filter(
            record => record.provider === 'call-report-reanalyzer',
        );
        expect(fresh).toHaveLength(1);
        expect(fresh[0].user_result).not.toHaveProperty('reanalysisRun');
    });

    it('переразбор по списку сам в пары отчёта периода не идёт: без предшественника-переразбора отчёта нет', async () => {
        const { useCase, ofType, rerunService } = makeUseCase({
            rows: [liteRow('t-1', '317')],
            records: [
                { ...oldRecord('1', 't-1', OLD_VERSION), status: 'superseded' },
                rerunRecord('11', '1', { reanalysisRun: LIST_KEY }),
            ],
        });

        const result = await useCase.execute(PERIOD, NOW);

        // Разбор по списку уже текущей версии — для периода «свежий».
        expect(rerunService.rerun).not.toHaveBeenCalled();
        expect(result.skipped).toBe(1);
        expect(ofType('ai-analytics-version-agreement')).toEqual([]);
        expect(result.reportIds).toEqual([]);
    });

    it('список прошёл поверх переразбора периода — пара отчёта периода берётся по предшественнику', async () => {
        const { useCase, ofType } = makeUseCase({
            rows: [liteRow('t-1', '317')],
            records: [
                { ...oldRecord('1', 't-1', OLD_VERSION), status: 'superseded' },
                { ...rerunRecord('5', '1'), status: 'superseded' },
                rerunRecord('11', '5', { reanalysisRun: LIST_KEY }),
            ],
        });

        const result = await useCase.execute(PERIOD, NOW);

        const reports = ofType('ai-analytics-version-agreement');
        expect(reports).toHaveLength(1);
        expect(reports[0].activity_id).toBe(
            `2026-06-25->${CALL_REPORT_PROMPT_VERSION}`,
        );
        expect(result.reportIds).toHaveLength(1);
    });

    it('неполный итог у периода — как раньше: запись создаётся (её доделает ночной догон)', async () => {
        const { useCase, ofType, db } = makeUseCase({
            rows: [liteRow('t-1', '317')],
            records: [oldRecord('1', 't-1', OLD_VERSION)],
            rerun: 'incomplete',
        });

        const result = await useCase.execute(PERIOD, NOW);

        expect(result).toMatchObject({ done: 1, failed: 0 });
        expect(db.find(record => record.id === '1')?.status).toBe('superseded');
        expect(
            ofType('agent-analysis').filter(
                record => record.provider === 'call-report-reanalyzer',
            ),
        ).toHaveLength(1);
    });
});
