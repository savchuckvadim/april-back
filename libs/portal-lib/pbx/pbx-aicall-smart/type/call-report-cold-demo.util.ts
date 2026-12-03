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
 * 02.12.2026): на холодном звонке и звонке под презентацию потребности не
 * оцениваются (решение владельца 03.12.2026: простая версия правила;
 * «до согласия на показ / после согласия» — позже, отдельной версией).
 * Общие константы правила — для задания модели (apps/event-sales,
 * contracts/call-cold-demo.contract) и страховки кодом после модели
 * (agent-gate).
 *
 * Метка правила в версиях разбора (`versions.rules`) стоит ТОЛЬКО у
 * разбора, в задании которого был блок правила (тип задания — из перечня).
 * Правило применяется к разбору целиком: блок был в задании И окончательный
 * тип — из перечня; иначе не применяется вовсе.
 */

/** Типы звонков, на которые действует правило: холодный и звонок под презентацию. */
export const CALL_REPORT_COLD_DEMO_CALL_TYPES = [
    'cold',
    'call',
] as const satisfies readonly CallReportCallTypeCode[];

/** Разделы, неактуальные по правилу: «Выявление потребностей». */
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
 * Блок правила был в задании разбора: метка правил разбора несёт правило.
 * По ней же факты потребностей (выявлены ли, сколько) не идут в
 * ограничители методики — потребности в таком звонке не оценивались.
 */
export const isColdDemoInTask = (
    rulesTag: string | null | undefined,
): boolean => hasAnalysisRule(rulesTag, PORTAL_ANALYSIS_RULE.coldDemo);

/**
 * Правило применяется к разбору: блок правила был в задании (метка правил
 * разбора несёт правило) И окончательный тип звонка — из перечня. Разбор
 * без метки (старый, с портала без правила, задание другого типа) — false.
 */
export function isColdDemoRuleApplied(
    rulesTag: string | null | undefined,
    callType: string | null | undefined,
): boolean {
    return isColdDemoInTask(rulesTag) && isColdDemoCallType(callType);
}
