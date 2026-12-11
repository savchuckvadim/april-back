import { Logger } from '@nestjs/common';
import type { AgentCallAnalysisDto } from '../../agent-gate/dto/agent-analysis-request.dto';
import { prepareAgentAnalysis } from '../../agent-gate/services/agent-analysis-prepare.util';
import { CallReportProcessor } from '../queue/call-report.processor';
import { RULES_DOMAIN } from './analysis-rules.fixture';

/**
 * Стадия ANALYZE для спек правил разбора портала: классификатор отдал тип и
 * уверенность, фокус-разбор — готовый ответ; процессор уточняет тип
 * синтезом, ставит версии и отдаёт разбор подставному приёму, а тест
 * проводит его через настоящий приём (prepareAgentAnalysis).
 */

const makeJob = () =>
    ({
        id: 'job-1',
        data: {
            domain: RULES_DOMAIN,
            activityId: 101,
            dealId: 555,
            durationSec: 700,
            transcriptionId: '42',
        },
        opts: { attempts: 2 },
        attemptsMade: 0,
    }) as never;

/** Логгер без вывода — для приёма в тесте. */
export const quietLogger = (): Logger => {
    const logger = new Logger('test');
    jest.spyOn(logger, 'log').mockImplementation();
    jest.spyOn(logger, 'warn').mockImplementation();
    return logger;
};

/**
 * Стадия ANALYZE с правилами портала `analysisRules`: `classified` — ответ
 * классификатора, `analysis` — ответ фокус-разбора.
 */
export function runRulesStage(
    classified: { callType: string | null; classifyConfidence?: number },
    analysis: Record<string, unknown>,
    analysisRules: readonly string[],
) {
    const analysisIntake = {
        intake: jest.fn().mockResolvedValue({ aiId: '9', smartItemId: 777 }),
    };
    const alerts = {
        notifyIfNeeded: jest.fn().mockResolvedValue({
            status: 'skipped',
            kind: null,
            delivered: [],
        }),
    };
    const focusAnalysis = {
        runWithOutcome: jest
            .fn()
            .mockResolvedValue({ analysis, providerFailure: false }),
    };
    const processor = new CallReportProcessor(
        {
            executeAnalyze: jest.fn().mockResolvedValue({
                transcriptionId: '42',
                provider: 'yandex',
                resumeSaved: true,
                recomendationSaved: true,
                ...classified,
            }),
        } as never,
        { dispatch: jest.fn() } as never,
        { createBaseItem: jest.fn() } as never,
        { run: jest.fn().mockResolvedValue(null) } as never,
        focusAnalysis as never,
        {
            build: jest.fn().mockResolvedValue({
                certainty: 'rich',
                history: [],
                identity: [],
            }),
            renderForPrompt: jest.fn().mockReturnValue(''),
        } as never,
        analysisIntake as never,
        { run: jest.fn() } as never,
        {
            findPipelineById: jest
                .fn()
                .mockResolvedValue({ id: '42', text: 'алло, здравствуйте' }),
        } as never,
        {
            resolve: jest.fn().mockResolvedValue({
                deepAnalysisEnabled: true,
                deepAnalysisModel: null,
                complianceReviewEnabled: false,
                analysisRules,
            }),
        } as never,
        {
            find: jest.fn().mockResolvedValue({ relatedReportIds: [] }),
        } as never,
        {
            resolve: jest.fn().mockResolvedValue({
                codes: ['cold'],
                types: {},
                source: 'builtin',
            }),
        } as never,
        alerts as never,
    );
    /** Что ушло в приём: разбор, как его отдал конвейер. */
    const intakeArg = (): AgentCallAnalysisDto =>
        (
            analysisIntake.intake.mock.calls[0] as unknown[]
        )[2] as AgentCallAnalysisDto;
    return {
        handle: () => processor.handleAnalyze(makeJob()),
        intakeArg,
        /** Тип задания, с которым конвейер позвал фокус-разбор. */
        taskCallType: (): unknown =>
            (focusAnalysis.runWithOutcome.mock.calls[0] as unknown[])[2],
        /** Что ушло в алерт руководителю в день звонка. */
        alerted: (): AgentCallAnalysisDto =>
            (
                alerts.notifyIfNeeded.mock.calls[0] as unknown[]
            )[1] as AgentCallAnalysisDto,
        /** Разбор после приёма — как он ложится в ais. */
        accepted: (): AgentCallAnalysisDto =>
            prepareAgentAnalysis(
                '42',
                'call-report-analyzer',
                intakeArg(),
                700,
                quietLogger(),
            ),
    };
}
