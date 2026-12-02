import {
    hasAnalysisRule,
    PORTAL_ANALYSIS_RULE,
} from '../../../store/ai-settings/portal-analysis-rules.types';
import type {
    CallReportCallTypeCode,
    CallReportSectionCode,
} from './pbx-aicall-smart.type';

/**
 * Правило разбора портала «холодный звонок — цель показ» (код cold_demo,
 * 02.12.2026): на холодном звонке и звонке под презентацию менеджер
 * добивается согласия клиента посмотреть систему; потребности до согласия
 * не выявляются. Общие константы правила — для задания модели
 * (apps/event-sales, contracts/call-cold-demo.contract) и страховки кодом
 * после модели (agent-gate).
 */

/** Типы звонков, на которые действует правило: холодный и звонок под презентацию. */
export const CALL_REPORT_COLD_DEMO_CALL_TYPES = [
    'cold',
    'call',
] as const satisfies readonly CallReportCallTypeCode[];

/**
 * Разделы, неактуальные по правилу: «Выявление потребностей». Код не знает,
 * согласился ли клиент на показ, поэтому раздел неактуален у этих типов
 * всегда (умолчание 02.12.2026 до ответа владельца).
 */
export const CALL_REPORT_COLD_DEMO_UNREACHED_SECTIONS = [
    'NEEDS',
] as const satisfies readonly CallReportSectionCode[];

/** Тип звонка — из перечня правила. */
export const isColdDemoCallType = (
    callType: string | null | undefined,
): boolean =>
    typeof callType === 'string' &&
    (CALL_REPORT_COLD_DEMO_CALL_TYPES as readonly string[]).includes(callType);

/**
 * Правило действует на разбор: метка правил разбора (`versions.rules`) несёт
 * правило, и тип звонка — из перечня правила. Разбор без метки (старый или
 * с портала без правила) — false.
 */
export function isColdDemoRuleApplied(
    rulesTag: string | null | undefined,
    callType: string | null | undefined,
): boolean {
    return (
        hasAnalysisRule(rulesTag, PORTAL_ANALYSIS_RULE.coldDemo) &&
        isColdDemoCallType(callType)
    );
}
