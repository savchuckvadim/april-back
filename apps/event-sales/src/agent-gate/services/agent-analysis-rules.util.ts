import { Logger } from '@nestjs/common';
import { AgentCallAnalysisDto } from '../dto/agent-analysis-request.dto';
import { applyChecklistLostRule } from './agent-analysis-checklist-lost.util';
import { applyColdDemoRule } from './agent-analysis-cold-demo.util';

/**
 * Правила разбора портала после модели (02.12.2026) — страховка кодом к
 * блокам правил в задании: модель может не послушаться, а итог разбора
 * должен следовать правилу. Флаг правила читается из метки правил самого
 * разбора (`versions.rules`; до сборки версий — служебная метка `rulesTag`
 * фокус-разбора), а не из настроек портала: приём, переразбор и догон ведут
 * себя одинаково, а старые разборы без метки не меняются.
 *
 * Вызывается там же, где правила обрыва связи: при приёме разбора
 * (normalizeAgentAnalysis) и в фокус-разборе до ограничителей методики.
 * Чистые идемпотентные функции: исходный dto не мутируется.
 */

/**
 * Страховка одного правила: `rulesTag` — метка правил разбора; правила в
 * ней нет — разбор возвращается как есть.
 */
export type AnalysisRuleGuard = (
    where: string,
    dto: AgentCallAnalysisDto,
    rulesTag: string,
    logger: Pick<Logger, 'log'>,
) => AgentCallAnalysisDto;

/**
 * Страховки правил разбора портала в порядке перечня: холодный звонок —
 * раздел «Выявление потребностей» неактуален (agent-analysis-cold-demo);
 * чек-листы при обрыве связи — пункты, не выполненные к моменту обрыва,
 * «не оценивались»
 * (agent-analysis-checklist-lost).
 */
const ANALYSIS_RULE_GUARDS: readonly AnalysisRuleGuard[] = [
    applyColdDemoRule,
    applyChecklistLostRule,
];

/** Метка правил разбора портала, с которой сделан разбор; нет — null. */
export function analysisRulesTagOfDto(
    dto: Pick<AgentCallAnalysisDto, 'versions' | 'rulesTag'>,
): string | null {
    return dto.versions?.rules || dto.rulesTag || null;
}

/**
 * Все страховки правил разбора портала — в одном порядке для приёма и
 * фокус-разбора. Разбор без метки правил (старый, портал без правил)
 * возвращается тем же объектом. `where` — чей разбор, для журнала.
 */
export function applyAnalysisRules(
    where: string,
    dto: AgentCallAnalysisDto,
    logger: Pick<Logger, 'log'>,
): AgentCallAnalysisDto {
    const rulesTag = analysisRulesTagOfDto(dto);
    if (rulesTag === null) return dto;
    return ANALYSIS_RULE_GUARDS.reduce(
        (current, guard) => guard(where, current, rulesTag, logger),
        dto,
    );
}

/** Без журнала: строки страховок пишет приём того же разбора. */
const SILENT_LOG: Pick<Logger, 'log'> = { log: () => undefined };

/**
 * Разбор для читателей вне приёма (алерт руководителю в день звонка): те же
 * страховки правил портала, что при приёме, на окончательном типе, — без
 * повторных строк в журнал. Разбор без метки правил (портал без правил) —
 * тот же объект.
 */
export function analysisWithRules(
    dto: AgentCallAnalysisDto,
): AgentCallAnalysisDto {
    return applyAnalysisRules('', dto, SILENT_LOG);
}
