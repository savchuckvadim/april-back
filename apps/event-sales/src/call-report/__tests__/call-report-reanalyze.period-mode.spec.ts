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
 * номерам. И обратная граница: переразбор по списку не попадает в пары
 * отчёта согласия версий периода.
 */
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

    it('переразбор по списку не идёт в пары отчёта согласия версий периода', async () => {
        const listRun = {
            ...oldRecord('11', 't-1', CALL_REPORT_PROMPT_VERSION),
            provider: 'call-report-reanalyzer',
            user_result: {
                ...oldRecord('11', 't-1', CALL_REPORT_PROMPT_VERSION)
                    .user_result,
                reanalysisOf: '1',
                reanalysisRun: 'list:3f9a1c0b7d2e',
            },
        };
        const { useCase, ofType, rerunService } = makeUseCase({
            rows: [liteRow('t-1', '317')],
            records: [
                { ...oldRecord('1', 't-1', OLD_VERSION), status: 'superseded' },
                listRun,
            ],
        });

        const result = await useCase.execute(PERIOD, NOW);

        // Разбор по списку уже текущей версии — для периода «свежий».
        expect(rerunService.rerun).not.toHaveBeenCalled();
        expect(result.skipped).toBe(1);
        expect(ofType('ai-analytics-version-agreement')).toEqual([]);
        expect(result.reportIds).toEqual([]);
    });
});
