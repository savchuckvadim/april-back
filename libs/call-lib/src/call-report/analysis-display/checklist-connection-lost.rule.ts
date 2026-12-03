import { isConnectionLostOutcome } from '@lib/portal-lib/pbx/pbx-aicall-smart/type/call-report-connection-lost.util';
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
 * по пунктам, до которых разговор не дошёл). При обрыве пункты «Хвоста» и
 * 5К, не выполненные к моменту обрыва, не оцениваются — «не оценивались», а
 * не «не выполнены» (менеджера за оборванный разговор не штрафуем); итог
 * чек-листа — «не оценён». Общие константы правила — для задания модели
 * (apps/event-sales, contracts/call-checklist-connection-lost.contract) и
 * страховки кодом после модели (agent-gate).
 *
 * Метка правила в версиях разбора стоит только у разбора, в задании
 * которого был блок правила (тип задания — с чек-листами). Страховка
 * применяется к разбору целиком: блок был в задании, окончательный тип — с
 * чек-листами и ИСХОД разбора — «связь прервалась» (сбой «связь прервалась»
 * в списке сбоев при достигнутом итоге правило не включает).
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
 * чек-листами, исход — «связь прервалась».
 */
export function isChecklistLostRuleApplied(
    rulesTag: string | null | undefined,
    analysis: { callType?: unknown; outcome?: string | null },
): boolean {
    return (
        isChecklistLostInTask(rulesTag) &&
        callTypeHasChecklists(analysis.callType) &&
        isConnectionLostOutcome(analysis)
    );
}
