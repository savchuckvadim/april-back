import { createHash } from 'crypto';
import { CallReportProcessor } from '../queue/call-report.processor';
import {
    AI_ANALYSIS_SERIES_START,
    comparableFromVersions,
    PROMPT_SERIES_START,
    versionDate,
    versionFieldSeriesDate,
    versionSeriesDate,
} from '@lib/sales-ai-analytics';
import {
    buildAnalysisVersions,
    buildRegistryHash,
    CALL_REPORT_ATTRIBUTION_VERSION,
    CALL_REPORT_CLASSIFIER_VERSION,
    CALL_REPORT_PROMPT_VERSION,
    CALL_REPORT_REGISTRY_BUILTIN,
    CALL_REPORT_RUBRIC_VERSION,
} from '../contracts/call-report-versions.const';

const DOMAIN = 'test.bitrix24.ru';
const REGISTRY_CODES = ['presentation', 'cold', 'call'];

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

/**
 * Минимальный набор зависимостей стадии ANALYZE: конвейер отдал звонок,
 * фокус-разбор вернул результат, intake его записал. Остальное — заглушки.
 */
const makeDeps = (analysis: Record<string, unknown> = { callType: 'cold' }) => {
    const pipeline = {
        executeAnalyze: jest.fn().mockResolvedValue({
            transcriptionId: '42',
            provider: 'yandex',
            resumeSaved: true,
            recomendationSaved: true,
            callType: 'cold',
        }),
    };
    const focusAnalysis = {
        runWithOutcome: jest
            .fn()
            .mockResolvedValue({ analysis, providerFailure: false }),
    };
    const deepAnalysis = { run: jest.fn().mockResolvedValue(null) };
    const analysisIntake = {
        intake: jest.fn().mockResolvedValue({ aiId: '9', smartItemId: 777 }),
    };
    const transcriptionStore = {
        findPipelineById: jest
            .fn()
            .mockResolvedValue({ id: '42', text: 'алло, здравствуйте' }),
    };
    const contextBuilder = {
        build: jest.fn().mockResolvedValue({
            certainty: 'rich',
            history: [],
            identity: [],
        }),
        renderForPrompt: jest.fn().mockReturnValue(''),
    };
    const settingsService = {
        resolve: jest.fn().mockResolvedValue({
            deepAnalysisEnabled: true,
            deepAnalysisModel: null,
            complianceReviewEnabled: false,
        }),
    };
    const listLinker = {
        find: jest.fn().mockResolvedValue({ relatedReportIds: [] }),
    };
    const callTypeRegistry = {
        resolve: jest.fn().mockResolvedValue({
            codes: REGISTRY_CODES,
            types: {},
            source: 'builtin',
        }),
    };
    const alerts = {
        notifyIfNeeded: jest.fn().mockResolvedValue({
            status: 'skipped',
            kind: null,
            delivered: [],
        }),
    };
    const processor = new CallReportProcessor(
        pipeline as never,
        { dispatch: jest.fn() } as never,
        { createBaseItem: jest.fn() } as never,
        deepAnalysis as never,
        focusAnalysis as never,
        contextBuilder as never,
        analysisIntake as never,
        { run: jest.fn() } as never,
        transcriptionStore as never,
        settingsService as never,
        listLinker as never,
        callTypeRegistry as never,
        alerts as never,
    );
    return { processor, analysisIntake, callTypeRegistry, alerts };
};

/** Разбор, который intake получил на запись. */
const intakenAnalysis = (analysisIntake: {
    intake: jest.Mock;
}): Record<string, unknown> =>
    (analysisIntake.intake.mock.calls[0] as unknown[])[2] as Record<
        string,
        unknown
    >;

describe('CallReportProcessor — версии разбора (план AI-аналитики §5.4)', () => {
    afterEach(() => jest.clearAllMocks());

    it('каждый новый разбор несёт пять версий', async () => {
        const { processor, analysisIntake } = makeDeps();
        await processor.handleAnalyze(makeJob());

        expect(analysisIntake.intake).toHaveBeenCalledTimes(1);
        const versions = intakenAnalysis(analysisIntake).versions as Record<
            string,
            string
        >;
        expect(versions).toEqual({
            prompt: CALL_REPORT_PROMPT_VERSION,
            rubric: CALL_REPORT_RUBRIC_VERSION,
            registry: buildRegistryHash(REGISTRY_CODES),
            attribution: CALL_REPORT_ATTRIBUTION_VERSION,
            classifier: CALL_REPORT_CLASSIFIER_VERSION,
        });
        for (const value of Object.values(versions)) {
            expect(typeof value).toBe('string');
            expect(value.length).toBeGreaterThan(0);
        }
    });

    it('registry — короткий sha1 отсортированных кодов реестра домена', async () => {
        const { processor, analysisIntake, callTypeRegistry } = makeDeps();
        await processor.handleAnalyze(makeJob());

        expect(callTypeRegistry.resolve).toHaveBeenCalledWith(DOMAIN);
        const expected = createHash('sha1')
            .update('call,cold,presentation')
            .digest('hex')
            .slice(0, 12);
        const versions = intakenAnalysis(analysisIntake).versions as {
            registry: string;
        };
        expect(versions.registry).toBe(expected);
    });

    it('реестр недоступен (ошибка) — registry="builtin", разбор записывается', async () => {
        const { processor, analysisIntake, callTypeRegistry } = makeDeps();
        callTypeRegistry.resolve.mockRejectedValue(new Error('knowledge down'));
        await processor.handleAnalyze(makeJob());

        expect(analysisIntake.intake).toHaveBeenCalledTimes(1);
        const versions = intakenAnalysis(analysisIntake).versions as {
            registry: string;
            prompt: string;
        };
        expect(versions.registry).toBe(CALL_REPORT_REGISTRY_BUILTIN);
        expect(versions.prompt).toBe(CALL_REPORT_PROMPT_VERSION);
    });

    it('версии, уже проставленные разбором, не перезаписываются', async () => {
        const preset = {
            prompt: 'external-v9',
            rubric: 'sections-7-v1',
            registry: 'abc',
            attribution: '2026-01-01',
            classifier: '2026-01-01',
        };
        const { processor, analysisIntake, callTypeRegistry } = makeDeps({
            callType: 'cold',
            versions: preset,
        });
        await processor.handleAnalyze(makeJob());

        expect(intakenAnalysis(analysisIntake).versions).toEqual(preset);
        expect(callTypeRegistry.resolve).not.toHaveBeenCalled();
    });

    it('алерт РОПу вызывается после intake с id смарт-элемента', async () => {
        const { processor, analysisIntake, alerts } = makeDeps({
            callType: 'presentation',
            riskFlags: ['conflict'],
        });
        await processor.handleAnalyze(makeJob());

        expect(alerts.notifyIfNeeded).toHaveBeenCalledWith(
            DOMAIN,
            expect.objectContaining({ callType: 'presentation' }),
            expect.objectContaining({ id: '42' }),
            777,
        );
        const intakeOrder = analysisIntake.intake.mock.invocationCallOrder[0];
        const alertOrder = alerts.notifyIfNeeded.mock.invocationCallOrder[0];
        expect(alertOrder).toBeGreaterThan(intakeOrder);
    });

    it('intake упал — алерт не отправляется, джоб не падает', async () => {
        const { processor, analysisIntake, alerts } = makeDeps();
        analysisIntake.intake.mockRejectedValue(new Error('bitrix down'));
        await expect(
            processor.handleAnalyze(makeJob()),
        ).resolves.toBeUndefined();
        expect(alerts.notifyIfNeeded).not.toHaveBeenCalled();
    });
});

describe('buildRegistryHash / buildAnalysisVersions', () => {
    it('хэш не зависит от порядка кодов и различает наборы', () => {
        expect(buildRegistryHash(['a', 'b'])).toBe(
            buildRegistryHash(['b', 'a']),
        );
        expect(buildRegistryHash(['a', 'b'])).not.toBe(
            buildRegistryHash(['a', 'b', 'c']),
        );
        expect(buildRegistryHash(['a', 'b'])).toHaveLength(12);
    });

    it('buildAnalysisVersions подставляет хэш реестра в registry', () => {
        expect(buildAnalysisVersions('deadbeef')).toEqual({
            prompt: CALL_REPORT_PROMPT_VERSION,
            rubric: CALL_REPORT_RUBRIC_VERSION,
            registry: 'deadbeef',
            attribution: CALL_REPORT_ATTRIBUTION_VERSION,
            classifier: CALL_REPORT_CLASSIFIER_VERSION,
        });
    });
});

/**
 * ГРАНИЦА СРАВНИМОЙ ИСТОРИИ. Правки промпта 25.09.2026 (расшифровка с
 * метками [mm:ss], таймкоды и реакция у возражений — Фаза 3, П6/П8)
 * меняют вход и схему ответа модели — ряд разорван с 25.09. Правки
 * 20.10.2026 (v2.4: определения и доказательства риск-флагов, флаг
 * door_closed) и 21.10.2026 (v2.5: флаги promise и client_negative убраны
 * совсем) оценки разделов не меняют — МИНОРНЫЕ: версия несёт свою дату,
 * но входит в общую серию накопленной истории (решение владельца
 * 20.10.2026: одна серия от 25.06.2026), и граница НЕ сдвигается.
 */
describe('версии промпта и классификатора 21.10.2026 — минорные, общая серия', () => {
    /** Начало общей серии накопленной истории. */
    const SERIES_BOUNDARY = AI_ANALYSIS_SERIES_START;

    it('версия промпта поднята, несёт свою дату и записана в таблицу серий', () => {
        // v3.1 (06.11.2026): факты для отчётов руководителю (исход, вид
        // шага, тема возражения, сбои, цены, допродажа, самопредставление)
        // — минорная, в общей серии; v3.0 (01.11.2026) — по существу, но
        // тоже в серии (решение владельца: оценки должны продолжаться).
        // v3.2 (16.11.2026): три кода сбоев CRM и время в звонке —
        // минорная, в общей серии.
        // v3.3 (17.11.2026): проход «движение сделки» разделён на два вызова
        // — минорная, в общей серии.
        // v3.5 (26.11.2026): обрыв связи — не вина менеджера (общее правило,
        // исход и сбой «связь прервалась») — минорная, в общей серии.
        // v3.7 (07.12.2026): специальность «Специалист по закупкам» —
        // минорная, в общей серии.
        // v3.9 (09.12.2026): клиент сам закончил разговор — не обрыв; что не
        // возражение — минорная, в общей серии.
        expect(CALL_REPORT_PROMPT_VERSION).toBe('focus-v3.9-2026-12-09');
        expect(versionDate(CALL_REPORT_PROMPT_VERSION)).toBe('2026-12-09');
        expect(PROMPT_SERIES_START['focus-v3.2-2026-11-16']).toBe(
            SERIES_BOUNDARY,
        );
        expect(PROMPT_SERIES_START['focus-v3.1-2026-11-06']).toBe(
            SERIES_BOUNDARY,
        );
        expect(PROMPT_SERIES_START['focus-v3.0-2026-11-01']).toBe(
            SERIES_BOUNDARY,
        );
        expect(PROMPT_SERIES_START[CALL_REPORT_PROMPT_VERSION]).toBe(
            SERIES_BOUNDARY,
        );
        expect(versionSeriesDate(CALL_REPORT_PROMPT_VERSION)).toBe(
            SERIES_BOUNDARY,
        );
        // Предыдущие минорные версии тоже в серии — строки v2.4, v2.5 и
        // v2.6 сравнимы в одной матрице.
        expect(PROMPT_SERIES_START['focus-v2.4-2026-10-20']).toBe(
            SERIES_BOUNDARY,
        );
        expect(PROMPT_SERIES_START['focus-v2.5-2026-10-21']).toBe(
            SERIES_BOUNDARY,
        );
    });

    it('классификатор 21.10.2026 (тип «Приглашение на мероприятие») — минорная: записан в серию поля', () => {
        expect(CALL_REPORT_CLASSIFIER_VERSION).toBe('2026-10-21');
        expect(
            versionFieldSeriesDate(
                'classifier',
                CALL_REPORT_CLASSIFIER_VERSION,
            ),
        ).toBe(SERIES_BOUNDARY);
        // Прежний классификатор остаётся в той же серии.
        expect(versionFieldSeriesDate('classifier', '2026-09-05')).toBe(
            SERIES_BOUNDARY,
        );
    });

    it('граница сравнимой истории осталась в начале общей серии', () => {
        const boundary = comparableFromVersions(
            buildAnalysisVersions('deadbeef'),
        );
        expect(boundary).toBe(SERIES_BOUNDARY);
        expect(
            comparableFromVersions({
                ...buildAnalysisVersions('deadbeef'),
                prompt: 'focus-v2.3-2026-09-25',
            }),
        ).toBe(boundary);
    });
});
