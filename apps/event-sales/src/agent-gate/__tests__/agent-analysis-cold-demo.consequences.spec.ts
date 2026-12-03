import { Logger } from '@nestjs/common';
import { mapLiteAnalysis } from '@lib/call-lib/call-report-analytics/lib/analytics-lite.mapper';
import { mapLiteStyle } from '@lib/call-lib/call-report-analytics/lib/analytics-lite-style.mapper';
import { buildCallReportSmartFields } from '@lib/call-lib/call-report/services/call-report-smart-fields.builder';
import type { CallReportSmartWriteMode } from '@lib/call-lib/call-report/services/call-report-smart-writer.types';
import { callBadgeState, resolveLiteSignal } from '@lib/sales-ai-analytics';
import type {
    AgentAnalysisVersionsDto,
    AgentCallAnalysisDto,
} from '../dto/agent-analysis-request.dto';
import { prepareAgentAnalysis } from '../services/agent-analysis-prepare.util';
import {
    buildAgentSmartItemInput,
    computeWeightedScore,
} from '../services/agent-analysis-smart-input.mapper';

/**
 * Следствия правила холодного звонка (cold_demo, 02.12.2026) по карте
 * плана: после приёма раздел «Выявление потребностей» неактуален, и дальше
 * всё подстраивается само, без правок витрины и бейджей:
 * - бейджи «Потребности не выявлены» и «Слабое выявление потребностей» —
 *   «неизвестно» (раздел не применим), а не «да»;
 * - взвешенная оценка карточки считается без раздела;
 * - признак «потребности выявлены» — «не оценивалось» (поля нет): поле
 *   карточки NEEDS_FOUND в новую карточку не пишется, в существующей
 *   снимается вместе с оценкой раздела, в стиле менеджера — null, сигнал
 *   «презентация без потребностей» не срабатывает (доли отчёта
 *   собственнику — owner-report.cold-demo.spec в sales-ai-analytics);
 * - страница звонка раздел не показывает (её спека — в kpi-report-sales,
 *   call-page-cold-demo.spec).
 * Тот же разбор без метки правил (старый или с портала без правила) — как
 * раньше.
 */

const VERSIONS: AgentAnalysisVersionsDto = {
    prompt: 'focus-v3.5-2026-11-26',
    rubric: 'sections-7-v2',
    registry: 'abc',
    attribution: '2026-08-24',
    classifier: '2026-10-21',
};

/** Холодный звонок: модель оценила потребности (3 из 10) и отметила «не выявлены». */
const analysis = (versions: AgentAnalysisVersionsDto): AgentCallAnalysisDto =>
    ({
        callType: 'cold',
        score: 6,
        needsFound: false,
        // Показ на холодном бывает: сигнал «презентация без потребностей»
        // не должен срабатывать по «не оценивалось».
        presentationDone: true,
        sections: [
            { section: 'GREETING', relevance: 100, score: 8 },
            {
                section: 'NEEDS',
                relevance: 60,
                score: 3,
                analysis: 'Потребности не выявлены',
                advice: 'Спросить о задачах',
            },
            { section: 'CLOSING', relevance: 80, score: 7 },
        ],
        versions,
    }) as AgentCallAnalysisDto;

const quiet = (): Logger => {
    const logger = new Logger('test');
    jest.spyOn(logger, 'log').mockImplementation();
    jest.spyOn(logger, 'warn').mockImplementation();
    return logger;
};

/** Разбор после приёма — как его записывает ais и видят витрина и карточка. */
const accepted = (versions: AgentAnalysisVersionsDto): AgentCallAnalysisDto =>
    prepareAgentAnalysis(
        '5363',
        'call-report-pipeline',
        analysis(versions),
        300,
        quiet(),
    );

/** Лёгкая строка витрины из записанного разбора (как в data-сервисе аналитики). */
const liteRow = (dto: AgentCallAnalysisDto) => {
    const record = JSON.parse(JSON.stringify(dto)) as Record<string, unknown>;
    return { ...mapLiteAnalysis(record), style: mapLiteStyle(record) };
};

/** Ключ поля карточки «Потребности выявлены» в подставной раскладке смарта. */
const NEEDS_FOUND_FIELD = 'ufCrmNeedsFound';

/**
 * Поля карточки по разбору — та же раскладка, что у приёма; режим — новая
 * карточка или обновление существующей (переразбор, перезапись).
 */
const smartFieldsOf = (
    dto: AgentCallAnalysisDto,
    mode: CallReportSmartWriteMode,
): Record<string, unknown> =>
    buildCallReportSmartFields(
        buildAgentSmartItemInput({
            row: { id: '42', activityId: '101', text: 'расшифровка' } as never,
            rowLeadId: undefined,
            family: {} as never,
            dealContext: {},
            callDirection: undefined,
            gigachat: {},
            agentName: 'call-report-analyzer',
            dto,
        }),
        {
            entityTypeId: 1056,
            typeId: 128,
            ufKeyByCode: { NEEDS_FOUND: NEEDS_FOUND_FIELD },
            enumItems: {},
        },
        quiet(),
        mode,
    ) as Record<string, unknown>;

describe('правило холодного звонка: следствия после приёма', () => {
    const ruled = accepted({ ...VERSIONS, rules: 'cold-demo@1' });
    const old = accepted(VERSIONS);

    it('раздел потребностей неактуален и пуст; оценка модели не пересчитывается', () => {
        expect(ruled.sections?.find(item => item.section === 'NEEDS')).toEqual({
            section: 'NEEDS',
            relevance: 0,
        });
        expect(ruled.score).toBe(6);
        expect(old.sections?.find(item => item.section === 'NEEDS')).toEqual(
            expect.objectContaining({ relevance: 60, score: 3 }),
        );
    });

    it('бейджи «потребности не выявлены» и «слабое выявление» — «неизвестно»; без правила — «да»', () => {
        expect(callBadgeState('needs_missing', liteRow(ruled))).toBe('unknown');
        expect(callBadgeState('weak_needs', liteRow(ruled))).toBe('unknown');
        expect(callBadgeState('needs_missing', liteRow(old))).toBe('yes');
        expect(callBadgeState('weak_needs', liteRow(old))).toBe('yes');
    });

    it('взвешенная оценка карточки — без раздела потребностей', () => {
        // (8×100 + 7×80) / 180 × 10 = 75,6 → 76; с потребностями — 64.
        expect(computeWeightedScore(ruled)).toBe(76);
        expect(computeWeightedScore(old)).toBe(64);
    });

    it('признак потребностей: «не оценивалось» вместо «нет» — в записи, стиле и сигнале руководителю', () => {
        expect(JSON.parse(JSON.stringify(ruled))).not.toHaveProperty(
            'needsFound',
        );
        expect(liteRow(ruled).style.needsFound).toBeNull();
        expect(liteRow(ruled).style.needsNotAssessed).toBe(true);
        expect(liteRow(old).style.needsFound).toBe(false);
        expect(liteRow(old).style).not.toHaveProperty('needsNotAssessed');
        expect(resolveLiteSignal(liteRow(ruled))?.kind).not.toBe(
            'presentation_no_needs',
        );
        expect(resolveLiteSignal(liteRow(old))?.kind).toBe(
            'presentation_no_needs',
        );
    });

    it('поле карточки NEEDS_FOUND: с правилом в новую карточку не пишется, без правила — «Нет»', () => {
        expect(smartFieldsOf(ruled, 'create')).not.toHaveProperty(
            NEEDS_FOUND_FIELD,
        );
        expect(smartFieldsOf(old, 'create')[NEEDS_FOUND_FIELD]).toBe(0);
    });

    /**
     * Переразбор в существующую карточку (03.12.2026): прошлый разбор мог
     * оставить «Да» и оценку раздела. С правилом поле снимается (у
     * boolean-поля это 0 — как у новой карточки, в которую не писали), а у
     * неактуального раздела — оценка, разбор и советы.
     */
    it('существующая карточка: признак и раздел потребностей прошлого разбора снимаются', () => {
        const fields = smartFieldsOf(ruled, 'update');
        expect(fields[NEEDS_FOUND_FIELD]).toBe(0);
        expect(fields).toMatchObject({
            ufCrm128NeedsRelevance: 0,
            ufCrm128NeedsScore: '',
            ufCrm128NeedsAnalysis: '',
            ufCrm128NeedsAdvice: '',
        });
        const created = smartFieldsOf(ruled, 'create');
        expect(created.ufCrm128NeedsRelevance).toBe(0);
        expect(created).not.toHaveProperty('ufCrm128NeedsScore');
        expect(created).not.toHaveProperty('ufCrm128NeedsAnalysis');
        // Без правила раздел актуален — значения модели как раньше.
        expect(smartFieldsOf(old, 'update')).toMatchObject({
            ufCrm128NeedsRelevance: 60,
            ufCrm128NeedsScore: 3,
            ufCrm128NeedsAnalysis: 'Потребности не выявлены',
        });
    });

    it('метка правил остаётся в версиях записанного разбора', () => {
        expect(liteRow(ruled)).toMatchObject({
            versions: { rules: 'cold-demo@1' },
        });
        expect(liteRow(old).versions).not.toHaveProperty('rules');
    });
});
