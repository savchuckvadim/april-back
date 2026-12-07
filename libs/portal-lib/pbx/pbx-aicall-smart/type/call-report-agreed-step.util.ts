import {
    hasAnalysisRule,
    PORTAL_ANALYSIS_RULE,
} from '../../../store/ai-settings/portal-analysis-rules.types';
import type { CallReportCallTypeCode } from './pbx-aicall-smart.type';

/**
 * Правило разбора портала «итоги — только договорённость и предложение»
 * (код agreed_step, 07.12.2026; отзывы руководителя garantservisvoronezh
 * 04–07.12.2026): следующий шаг — только обоюдная договорённость, показ
 * назначен, когда названы день и время совместного просмотра, «что
 * предложили» — комплект и цена. Общие константы правила — для задания
 * модели (apps/event-sales, contracts/call-agreed-step.contract), страховки
 * кодом после модели (agent-gate) и страницы звонка (kpi-report-sales).
 *
 * Метка правила в версиях разбора (`versions.rules`) стоит ТОЛЬКО у
 * разбора, в задании которого был блок правила (тип задания — из перечня).
 */

/** Типы звонков, задание которых получает блок правила. */
export const CALL_REPORT_AGREED_STEP_CALL_TYPES = [
    'cold',
    'site_lead',
    'call',
    'presentation',
    'refine',
    'decision',
] as const satisfies readonly CallReportCallTypeCode[];

/**
 * Типы звонков, у которых при правиле пустой список предложенного — факт
 * «ничего не предложили» (страница звонка): презентация, доработка, решение.
 */
export const CALL_REPORT_AGREED_STEP_OFFER_CALL_TYPES = [
    'presentation',
    'refine',
    'decision',
] as const satisfies readonly CallReportCallTypeCode[];

/** Тип звонка — из тех, где при правиле ждут предложения купить. */
export const isAgreedStepOfferCallType = (
    callType: string | null | undefined,
): boolean =>
    typeof callType === 'string' &&
    (CALL_REPORT_AGREED_STEP_OFFER_CALL_TYPES as readonly string[]).includes(
        callType,
    );

/** Блок правила был в задании разбора: метка правил разбора несёт правило. */
export const isAgreedStepInTask = (
    rulesTag: string | null | undefined,
): boolean => hasAnalysisRule(rulesTag, PORTAL_ANALYSIS_RULE.agreedStep);
