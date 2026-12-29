import { IPCategory } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { PbxDealSalesTmcCategoryType } from '@lib/portal-lib/pbx-domain/portal-deal/sales/tmc/type/pbx-deal-sales-tmc.type';
import { EventReportContext } from '../context/event-report.context';
import { EVENT_REPORT_EVENT_TYPE } from '../../types/event-report.event-codes';

type TmcStage = PbxDealSalesTmcCategoryType['stages'][number];

/** Что стало с заявкой ТМЦ на презентацию в отчёте отдела продаж. */
export const TMC_REQUEST_OUTCOME = {
    /** Согласована: презентация назначена менеджеру ОП. */
    planned: 'planned',
    /** Презентация проведена — заявка сработала. */
    held: 'held',
    /** Презентации не было. */
    notHeld: 'notHeld',
} as const;

export type TmcRequestOutcome =
    (typeof TMC_REQUEST_OUTCOME)[keyof typeof TMC_REQUEST_OUTCOME];

/**
 * Стадия «ТМЦ Основной» под каждый исход.
 *
 * Ищем по `bitrixId`: на gsr у «Презентация назначена» (PRES_PLAN) и
 * «Презентация проведена» (WON) один и тот же код `sales_tmc_success`, и
 * поиск по коду отдавал первую из них. Код — запасной путь для портала, где
 * стадии заведены с другими bitrixId.
 */
const STAGE_BY_OUTCOME: Record<
    TmcRequestOutcome,
    { bitrixId: TmcStage['bitrixId']; code: TmcStage['code'] }
> = {
    planned: { bitrixId: 'PRES_PLAN', code: 'sales_tmc_pres_plan' },
    held: { bitrixId: 'WON', code: 'sales_tmc_success' },
    notHeld: { bitrixId: 'APOLOGY', code: 'sales_tmc_noresult' },
};

/** bitrixId стадии под исход; null — на портале такой стадии нет. */
export function tmcRequestStageId(
    category: Pick<IPCategory, 'stages'>,
    outcome: TmcRequestOutcome,
): string | null {
    const target = STAGE_BY_OUTCOME[outcome];
    const stages = category.stages ?? [];
    const stage =
        stages.find(({ bitrixId }) => bitrixId === target.bitrixId) ??
        stages.find(({ code }) => code === target.code);
    return stage?.bitrixId ?? null;
}

/**
 * Чем кончилась презентация по заявке ТМЦ — по отчёту отдела продаж.
 * `null` — сделку ТМЦ отчёт не двигает.
 *
 *  - проведена или продажа → `held`, в том числе когда клиент после
 *    презентации отказался: заявка сработала, отказ живёт в сделках ОП
 *    (так считала старая версия, решение владельца 29.12.2026);
 *  - отметку «проведена» сняли, отказ без презентации, нерезультативный
 *    отчёт без новой даты → `notHeld` (29.12.2026);
 *  - перенос на другую дату, недозвон, возврат в ТМЦ → `null`: заявка
 *    ещё в работе.
 *
 * Своё правило, отдельное от `getTmcTargetStageCode`: та считает стадию для
 * отчёта САМОГО сотрудника ТМЦ, где презентация означает «заявка подана».
 */
export function tmcRequestOutcomeOf(
    ctx: EventReportContext,
): TmcRequestOutcome | null {
    if (ctx.isNeedReturnToTmc || ctx.isNoCall || ctx.isNew) return null;
    // До проверки типа: снятую отметку фрейм шлёт отчётом-звонком.
    if (ctx.isPresentationCanceled) return TMC_REQUEST_OUTCOME.notHeld;
    if (ctx.reportEventType !== EVENT_REPORT_EVENT_TYPE.presentation) {
        return null;
    }
    if (ctx.isResult || ctx.isSuccessSale) return TMC_REQUEST_OUTCOME.held;
    if (ctx.isExpired) return null;
    return TMC_REQUEST_OUTCOME.notHeld;
}
