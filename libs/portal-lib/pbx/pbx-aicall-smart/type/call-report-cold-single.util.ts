import {
    PORTAL_ANALYSIS_RULE,
    type PortalAnalysisRuleCode,
} from '../../../store/ai-settings/portal-analysis-rules.types';
import type { CallReportCallTypeCode } from './pbx-aicall-smart.type';

/**
 * Правило разбора портала «один холодный звонок» (код cold_single,
 * 11.12.2026; просьба руководителя garantservisvoronezh: холодный звонок и
 * «Звонок (цель — презентация)» у них — один и тот же звонок, делить не
 * надо). На портале с правилом тип `call` не используется: такой звонок
 * считается холодным, а сам холодный называется «Холодный звонок».
 *
 * Правило читается из настроек портала (`analysisRules`), а не из метки
 * версий разбора: слить тип надо до того, как задание собрано. Слияние —
 * одна функция `coldSingleCallTypeOf`; её зовут все места, где тип звонка
 * фиксируется (классификатор и приор CRM, задание разбора, уточнение типа
 * синтезом, приём разбора извне). Общие константы правила — для задания
 * модели (apps/event-sales, contracts/call-cold-single.contract) и для
 * показа.
 */

/** Тип, которого на портале с правилом нет: «Звонок (цель — презентация)». */
export const CALL_REPORT_COLD_SINGLE_MERGED_CALL_TYPE =
    'call' satisfies CallReportCallTypeCode;

/** Тип, которым он считается: холодный звонок. */
export const CALL_REPORT_COLD_SINGLE_CALL_TYPE =
    'cold' satisfies CallReportCallTypeCode;

/** Название холодного звонка на портале с правилом. */
export const CALL_REPORT_COLD_SINGLE_TITLE = 'Холодный звонок';

/**
 * Типы звонков, задание разбора которых правило меняет (название этапа и
 * «главное на этапе» в профиле типа): только холодный — тип `call` до
 * задания не доходит.
 */
export const CALL_REPORT_COLD_SINGLE_CALL_TYPES = [
    CALL_REPORT_COLD_SINGLE_CALL_TYPE,
] as const satisfies readonly CallReportCallTypeCode[];

/** Правило включено в наборе правил портала. */
export const isColdSingleEnabled = (
    rules: readonly PortalAnalysisRuleCode[] | null | undefined,
): boolean => (rules ?? []).includes(PORTAL_ANALYSIS_RULE.coldSingle);

/**
 * Тип звонка на портале с набором правил `rules`: при правиле «один
 * холодный звонок» тип `call` становится `cold`. Правило выключено или тип
 * другой (в том числе не задан) — значение возвращается как есть.
 */
export function coldSingleCallTypeOf<T extends string | null | undefined>(
    callType: T,
    rules: readonly PortalAnalysisRuleCode[] | null | undefined,
): T | typeof CALL_REPORT_COLD_SINGLE_CALL_TYPE {
    return callType === CALL_REPORT_COLD_SINGLE_MERGED_CALL_TYPE &&
        isColdSingleEnabled(rules)
        ? CALL_REPORT_COLD_SINGLE_CALL_TYPE
        : callType;
}
