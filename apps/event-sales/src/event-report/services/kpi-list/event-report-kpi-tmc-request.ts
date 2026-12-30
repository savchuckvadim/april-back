import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { KpiEventPayload } from '../../../shared/kpi-list-flow/type/kpi-event-payload.type';
import { EventReportContext } from '../context/event-report.context';
import { tmcManagerIdOf } from '../deal/tmc-manager.util';
import {
    TMC_REQUEST_OUTCOME,
    tmcRequestOutcomeOf,
} from '../deal/tmc-request-outcome';
import { uniqueRecordTags } from './event-report-kpi-signs';

const COMMENT_PREFIX = 'Презентация по заявке ТМЦ';

/**
 * Презентация по заявке ТМЦ проведена — вторая копия её записей на
 * сотрудника ТМЦ, который подал заявку.
 *
 * Менеджер ОП получает свои строки как обычно; здесь те же строки, но
 * «автор» и «ответственный» — сотрудник ТМЦ, а «сотрудник» (`su`) остаётся
 * менеджером ОП: видно, кто презентацию провёл. Код уникальной записи —
 * код менеджера ОП с хвостом `_{id сотрудника ТМЦ}`, формат старого hook
 * (BitrixListFlowService.php:840): строки, уже лежащие на портале, не
 * задвоятся.
 *
 * Сотрудник ТМЦ неизвестен (в сделке назван сам менеджер ОП) — строк нет.
 */
export function tmcRequestPayloads(
    portal: PortalModel,
    ctx: EventReportContext,
    presDone: KpiEventPayload | null,
    uniqueRows: readonly KpiEventPayload[],
): KpiEventPayload[] {
    if (!presDone || ctx.isTmcMode) return [];
    if (tmcRequestOutcomeOf(ctx) !== TMC_REQUEST_OUTCOME.held) return [];
    const tmcId = tmcManagerIdOf(
        portal,
        ctx.currentTmcFromPresentation,
        ctx.workResponsibleId,
    );
    if (!tmcId) return [];

    return [
        presDone,
        ...uniqueRows.filter(row => row.dedup?.key.endsWith('_done')),
    ].map(row => forTmcManager(row, tmcId));
}

const forTmcManager = (
    row: KpiEventPayload,
    tmcId: number,
): KpiEventPayload => ({
    ...row,
    values: {
        ...row.values,
        author: tmcId,
        responsible: tmcId,
        // Автоматические признаки на копии не едут — один на отчёт.
        tags: uniqueRecordTags(row.values.tags),
        manager_comment: [COMMENT_PREFIX, row.values.manager_comment]
            .filter(Boolean)
            .join(': '),
    },
    ...(row.dedup
        ? { dedup: { ...row.dedup, key: `${row.dedup.key}_${tmcId}` } }
        : {}),
});
