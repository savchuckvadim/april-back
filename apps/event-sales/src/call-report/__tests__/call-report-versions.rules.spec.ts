import type { AgentCallAnalysisDto } from '../../agent-gate/dto/agent-analysis-request.dto';
import { CallReportProcessor } from '../queue/call-report.processor';
import {
    buildAnalysisVersions,
    CALL_REPORT_PROMPT_VERSION,
    rulesTagOf,
} from '../contracts/call-report-versions.const';
import { buildReanalysisRecord } from '../use-cases/call-report-reanalyze.record';

/**
 * Метка правил разбора портала в версиях (02.12.2026): разбор, задание
 * которого шло с правилами портала, несёт `versions.rules`; разбор без
 * правил — прежний набор версий, ключа `rules` нет вовсе.
 */

const DOMAIN = 'garantservisvoronezh.bitrix24.ru';

const makeJob = () =>
    ({
        id: 'job-1',
        data: {
            domain: DOMAIN,
            activityId: 101,
            dealId: 555,
            durationSec: 700,
            transcriptionId: '42',
        },
        opts: { attempts: 2 },
        attemptsMade: 0,
    }) as never;

/** Стадия ANALYZE: фокус-разбор вернул `analysis`, intake его записал. */
const makeProcessor = (analysis: Record<string, unknown>) => {
    const analysisIntake = {
        intake: jest.fn().mockResolvedValue({ aiId: '9', smartItemId: 777 }),
    };
    const processor = new CallReportProcessor(
        {
            executeAnalyze: jest.fn().mockResolvedValue({
                transcriptionId: '42',
                provider: 'yandex',
                resumeSaved: true,
                recomendationSaved: true,
                callType: 'cold',
            }),
        } as never,
        { dispatch: jest.fn() } as never,
        { createBaseItem: jest.fn() } as never,
        { run: jest.fn().mockResolvedValue(null) } as never,
        {
            runWithOutcome: jest
                .fn()
                .mockResolvedValue({ analysis, providerFailure: false }),
        } as never,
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
        {
            notifyIfNeeded: jest.fn().mockResolvedValue({
                status: 'skipped',
                kind: null,
                delivered: [],
            }),
        } as never,
    );
    const versionsOf = (): Record<string, string> =>
        (
            (analysisIntake.intake.mock.calls[0] as unknown[])[2] as {
                versions: Record<string, string>;
            }
        ).versions;
    return { processor, versionsOf };
};

describe('versions.rules — метка правил разбора портала', () => {
    afterEach(() => jest.clearAllMocks());

    it('buildAnalysisVersions: без метки ключа rules нет; с меткой — есть, после методики', () => {
        expect(Object.keys(buildAnalysisVersions('abc'))).not.toContain(
            'rules',
        );
        expect(
            Object.keys(buildAnalysisVersions('abc', 'polyansky@1.0.0', null)),
        ).not.toContain('rules');
        expect(
            buildAnalysisVersions('abc', 'polyansky@1.0.0', 'cold-demo@1'),
        ).toMatchObject({
            prompt: CALL_REPORT_PROMPT_VERSION,
            methodology: 'polyansky@1.0.0',
            rules: 'cold-demo@1',
        });
    });

    it('без правил — версии слово в слово как на проде (литерал снят с 863c8eba)', () => {
        const PROD = {
            // 09.12.2026 — focus-v3.9 (клиент сам закончил разговор — не
            // обрыв; что не возражение), прочее прежнее.
            prompt: 'focus-v3.9-2026-12-09',
            rubric: 'sections-7-v2',
            registry: 'abc',
            attribution: '2026-08-24',
            classifier: '2026-10-21',
        };
        // JSON — сравнение и состава, и порядка ключей записи.
        expect(JSON.stringify(buildAnalysisVersions('abc'))).toBe(
            JSON.stringify(PROD),
        );
        expect(
            JSON.stringify(
                buildAnalysisVersions('abc', 'polyansky@1.0.0', null),
            ),
        ).toBe(JSON.stringify({ ...PROD, methodology: 'polyansky@1.0.0' }));
    });

    it('rulesTagOf: метка из служебного поля разбора; нет или пусто — null', () => {
        expect(rulesTagOf({ rulesTag: 'cold-demo@1' })).toBe('cold-demo@1');
        expect(rulesTagOf({})).toBeNull();
        expect(rulesTagOf({ rulesTag: '' })).toBeNull();
        expect(rulesTagOf({ rulesTag: null })).toBeNull();
    });

    it('конвейер: разбор с правилами несёт versions.rules', async () => {
        const { processor, versionsOf } = makeProcessor({
            callType: 'cold',
            rulesTag: 'cold-demo@1',
        });
        await processor.handleAnalyze(makeJob());

        expect(versionsOf().rules).toBe('cold-demo@1');
    });

    it('конвейер: разбор без правил — ключа rules нет', async () => {
        const { processor, versionsOf } = makeProcessor({ callType: 'cold' });
        await processor.handleAnalyze(makeJob());

        expect(Object.keys(versionsOf())).not.toContain('rules');
    });

    it('переразбор и догон: метка из нового разбора; без правил версии прежние', () => {
        const base = {
            row: {
                id: 't-1',
                dedupKey: null,
                domain: DOMAIN,
                activityId: 'a-row',
                callId: null,
                callStartedAt: null,
                provider: 'yandex',
                status: 'done',
                text: 'текст',
                segments: null,
                durationSec: '600',
                entityType: 'deal',
                entityId: '5',
                userId: '317',
                createdAt: null,
                updatedAt: null,
            },
            old: { id: '41', user_result: {} },
            versions: buildAnalysisVersions('abc'),
            usage: {},
            model: null,
        };
        const withRules = buildReanalysisRecord({
            ...base,
            dto: {
                callType: 'cold',
                rulesTag: 'cold-demo@1',
            } as AgentCallAnalysisDto,
        });
        const without = buildReanalysisRecord({
            ...base,
            dto: { callType: 'cold' } as AgentCallAnalysisDto,
        });

        expect(withRules.user_result).toMatchObject({
            versions: { ...buildAnalysisVersions('abc'), rules: 'cold-demo@1' },
        });
        expect(
            (without.user_result as { versions: Record<string, string> })
                .versions,
        ).toEqual(buildAnalysisVersions('abc'));
    });
});
