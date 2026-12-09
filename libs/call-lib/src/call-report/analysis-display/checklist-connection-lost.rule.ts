import { isCallCutShortBeforeResult } from '@lib/portal-lib/pbx/pbx-aicall-smart/type/call-report-connection-lost.util';
import {
    hasAnalysisRule,
    PORTAL_ANALYSIS_RULE,
} from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';
import {
    CALL_REPORT_CHECKLIST_CALL_TYPES,
    callTypeHasChecklists,
} from './analysis-display.rules';

/**
 * Правило разбора портала «чек-листы при обрыве связи» (код connection_lost,
 * 03.12.2026; прод, портал клиента: презентация оборвалась на 8-й минуте,
 * исход верный — «связь прервалась», а «Хвост» и 5К — «не выполнены» с ✗
 * по пунктам, до которых разговор не дошёл). При прерванном разговоре
 * пункты «Хвоста» и 5К, не выполненные к этому моменту, не оцениваются —
 * «не оценивались», а не «не выполнены» (менеджера за прерванный разговор
 * не штрафуем); итог чек-листа — «не оценён». Общие константы правила — для
 * задания модели (apps/event-sales,
 * contracts/call-checklist-connection-lost.contract) и страховки кодом после
 * модели (agent-gate).
 *
 * Версия 2 (09.12.2026, решение владельца): разговор, который клиент сам
 * закончил по своим обстоятельствам («мне надо бежать», «меня вызывают»;
 * признак `endedBy` разбора), — для чек-листов то же, что обрыв: пункты, до
 * которых не дошли, не оцениваются. Исход у такого разговора обычный, не
 * «связь прервалась».
 *
 * Метка правила в версиях разбора стоит только у разбора, в задании
 * которого был блок правила (тип задания — с чек-листами). Страховка
 * применяется к разбору целиком: блок был в задании, окончательный тип — с
 * чек-листами и разговор прерван ДО РЕЗУЛЬТАТА (isCallCutShortBeforeResult:
 * исход «связь прервалась» либо клиент закончил разговор без договорённости
 * и без отказа). Сбой «связь прервалась» в списке сбоев при достигнутом
 * итоге правило не включает; успел менеджер при словах клиента
 * договориться — чек-листы оцениваются как обычно.
 */

/** Типы звонков правила — те, у которых есть чек-листы «Хвост» и 5К. */
export const CALL_REPORT_CHECKLIST_LOST_CALL_TYPES =
    CALL_REPORT_CHECKLIST_CALL_TYPES;

/** Блок правила был в задании разбора: метка правил разбора несёт правило. */
export const isChecklistLostInTask = (
    rulesTag: string | null | undefined,
): boolean => hasAnalysisRule(rulesTag, PORTAL_ANALYSIS_RULE.connectionLost);

/**
 * Правило применяется к разбору: блок был в задании, окончательный тип — с
 * чек-листами, разговор прерван до результата (обрыв связи или клиент
 * закончил разговор без договорённости и без отказа).
 */
export function isChecklistLostRuleApplied(
    rulesTag: string | null | undefined,
    analysis: {
        callType?: unknown;
        outcome?: string | null;
        endedBy?: string | null;
    },
): boolean {
    return (
        isChecklistLostInTask(rulesTag) &&
        callTypeHasChecklists(analysis.callType) &&
        isCallCutShortBeforeResult(analysis)
    );
}
