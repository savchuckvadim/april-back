import { reanalysisListRunKey } from '@lib/sales-ai-analytics';
import { CALL_REPORT_PROMPT_VERSION } from '../contracts/call-report-versions.const';
import {
    containing,
    DOMAIN,
    liteRow,
    makeUseCase,
    NOW,
    OLD_VERSION,
    oldRecord,
    PERIOD,
} from './call-report-reanalyze.fixture';

/**
 * Переразбор по списку с типами звонков, заданными вручную: звонок с типом
 * переразбирается по нему, тип пишется в новую запись (manualCallType),
 * статус запуска несёт заданные типы, продолжение — ту же карту, повтор
 * списка с исправленным типом переразбирает звонок, уже сделанный этим
 * прогоном. Прогон по периоду переносит ручной тип старой записи.
 */
const IDS = ['4461', '4462', '4463'];
const RUN_KEY = reanalysisListRunKey(IDS);
const LIST = { domain: DOMAIN, transcriptionIds: IDS };

const threeCurrent = () => ({
    byId: { '4461': {}, '4462': {}, '4463': {} },
    records: [
        oldRecord('1', '4461', CALL_REPORT_PROMPT_VERSION),
        oldRecord('2', '4462', CALL_REPORT_PROMPT_VERSION),
        oldRecord('3', '4463', CALL_REPORT_PROMPT_VERSION),
    ],
});

/** Активные новые записи переразбора по номеру транскрипции. */
const freshOf = (
    fixture: ReturnType<typeof makeUseCase>,
    transcriptionId: string,
): Record<string, unknown> | undefined =>
    fixture
        .ofType('agent-analysis')
        .find(
            record =>
                record.transcription_id === transcriptionId &&
                record.provider === 'call-report-reanalyzer' &&
                record.status !== 'superseded',
        )?.user_result as Record<string, unknown> | undefined;

describe('CallReportReanalyzeUseCase: тип звонка вручную в прогоне по списку', () => {
    it('звонок с заданным типом переразобран с ним; тип — в новой записи и в статусе; остальные — как раньше', async () => {
        const fixture = makeUseCase(threeCurrent());
        await fixture.useCase.execute(
            { ...LIST, callTypes: { '4461': 'cold' } },
            NOW,
        );

        expect(fixture.rerunService.rerun).toHaveBeenCalledTimes(3);
        expect(fixture.rerunService.rerun).toHaveBeenCalledWith(
            containing({ transcriptionId: '4461', callType: 'cold' }),
        );
        expect(fixture.rerunService.rerun).toHaveBeenCalledWith({
            transcriptionId: '4462',
            source: containing({ classifierCallType: 'presentation' }),
            model: 'gpt-x',
            speakerLabelsSettings: containing({ deepAnalysisModel: 'gpt-x' }),
        });
        expect(freshOf(fixture, '4461')).toMatchObject({
            manualCallType: 'cold',
            classifierCallType: 'presentation',
            reanalysisRun: RUN_KEY,
        });
        expect(freshOf(fixture, '4462')).not.toHaveProperty('manualCallType');
        expect(
            fixture.ofType('call-report-reanalysis-run')[0].user_result,
        ).toMatchObject({
            runKey: RUN_KEY,
            callTypes: [{ transcriptionId: '4461', callType: 'cold' }],
        });
    });

    it('повтор списка с исправленным типом переразбирает уже сделанный этим прогоном звонок; ещё один повтор — пропуск', async () => {
        const fixture = makeUseCase(threeCurrent());
        await fixture.useCase.execute(LIST, NOW);
        fixture.rerunService.rerun.mockClear();

        await fixture.useCase.execute(
            { ...LIST, callTypes: { '4462': 'cold' } },
            NOW,
        );
        expect(fixture.rerunService.rerun).toHaveBeenCalledTimes(1);
        expect(fixture.rerunCall(0)).toMatchObject({
            transcriptionId: '4462',
            callType: 'cold',
        });
        const [status] = fixture.ofType('call-report-reanalysis-run');
        expect(status.user_result).toMatchObject({
            part: 2,
            done: 4,
            skippedBy: containing({ doneInRun: 2 }),
            callTypes: [{ transcriptionId: '4462', callType: 'cold' }],
        });

        fixture.rerunService.rerun.mockClear();
        await fixture.useCase.execute(
            { ...LIST, callTypes: { '4462': 'cold' } },
            NOW,
        );
        expect(fixture.rerunService.rerun).not.toHaveBeenCalled();
        // Следующий запуск без типов: в статусе их нет.
        await fixture.useCase.execute(LIST, NOW);
        expect(
            fixture.ofType('call-report-reanalysis-run')[0].user_result,
        ).not.toHaveProperty('callTypes');
    });

    it('продолжение несёт ту же карту типов; ключ и jobId — как без типов', async () => {
        const { useCase, queueDispatcher } = makeUseCase(threeCurrent());
        const callTypes = { '4463': 'decision' as const };
        await useCase.execute({ ...LIST, quota: 1, callTypes }, NOW);
        expect(queueDispatcher.dispatch).toHaveBeenCalledWith(
            'call-report',
            'call-report-reanalyze',
            { ...LIST, quota: 1, callTypes, part: 2 },
            `call-report-reanalyze:${DOMAIN}:${RUN_KEY}:run:part-2`,
            containing({ attempts: 1 }),
        );
    });
});

describe('CallReportReanalyzeUseCase: ручной тип в прогоне по периоду', () => {
    it('тип задания не передаётся отдельно, ручной тип старой записи переносится в новую', async () => {
        const old = oldRecord('1', 't-1', OLD_VERSION);
        const fixture = makeUseCase({
            rows: [liteRow('t-1', '317')],
            records: [
                {
                    ...old,
                    user_result: { ...old.user_result, manualCallType: 'cold' },
                },
            ],
        });
        await fixture.useCase.execute(PERIOD, NOW);

        expect(fixture.rerunService.rerun).toHaveBeenCalledTimes(1);
        expect(fixture.rerunCall(0)).not.toHaveProperty('callType');
        expect(freshOf(fixture, 't-1')).toMatchObject({
            manualCallType: 'cold',
            classifierCallType: 'presentation',
        });
        expect(freshOf(fixture, 't-1')).not.toHaveProperty('reanalysisRun');
    });
});
