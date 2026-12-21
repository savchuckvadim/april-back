import {
    AUTO_EVENT_TAG_CODE,
    EventTagDefinition,
    eventSignTags,
    eventTagAppliesTo,
    isAutoEventTagCode,
    isSaleSourceTag,
} from '@lib/portal-lib/store/app-settings/lib/event-tags.const';
import { ClientTypeCode } from '../../../client-type/lib/client-type.const';
import { clientTypeSnapshot } from '../../../client-type/lib/client-type-snapshot';
import {
    EVENT_REPORT_EVENT_TYPE,
    EventActionCode,
    EventReportEventType,
    isColdEventType,
} from '../../types/event-report.event-codes';
import type { EventReportContext } from '../context/event-report.context';
import { EEventReportEntityType } from '../init/event-report-init.types';
import type { KpiScenario } from './event-report-kpi-payload.builder';
import type { EventReportKpiHistorySigns } from './history/kpi-history.types';
import { reportSaleSources } from '../sale-source/sale-source';

/**
 * Признаки записи KPI и «ОП История» (задача «Отчёт alfacentr», 10.12.2026):
 * коды признаков события (`tags`) и тип клиента (`client_type`) — снимок на
 * момент отчёта. По ним отчёт KPI даёт подколонки «в т. ч. …» и разрез
 * «бюджет / коммерсы».
 */
export interface EventReportKpiSigns {
    /** Каталог признаков портала (`event_tags`); пусто — ручных признаков нет. */
    readonly tagCatalog: readonly EventTagDefinition[];
    /** Тип клиента: компания → сделка → лид; null — не задан или поля нет. */
    readonly clientType: ClientTypeCode | null;
    /**
     * Автоматические признаки по истории клиента в «ОП KPI» (17.12.2026),
     * решённые до записи отчёта; нет — по истории признаки не ставятся.
     */
    readonly history?: EventReportKpiHistorySigns;
}

/** Без установки (тесты, легаси-вызовы): ручных признаков и типа нет. */
export const NO_KPI_SIGNS: EventReportKpiSigns = {
    tagCatalog: [],
    clientType: null,
};

/**
 * Признаки отчёта по уже загруженному контексту: каталог портала и тип
 * клиента из компании, основной сделки (без неё — сделки запуска) и лида.
 * Запросов в Битрикс нет.
 */
export const resolveEventReportKpiSigns = (
    ctx: EventReportContext,
    tagCatalog: readonly EventTagDefinition[],
): EventReportKpiSigns => ({
    tagCatalog,
    clientType: clientTypeSnapshot(ctx.portal, {
        company: ctx.company,
        deal: ctx.currentBaseDeal ?? ctx.ownerDeal,
        lead: ctx.lead,
    }),
});

/**
 * «Взят в работу» (решение владельца 10.12.2026): результативный отчёт по
 * холодной работе (ХО, заявка, входящий лид) со статусом «в работе» или
 * «отложено» (`isInWork`: отложено — та же работа, просто на большой срок),
 * в котором запланировано следующее событие (любой план). Независимо от
 * того, создаётся основная сделка этим отчётом или она уже была. Недозвон,
 * лид без сделок, режим ТМЦ и постпродажа — без признака.
 */
export function isTakenToWorkReport(ctx: EventReportContext): boolean {
    return (
        isColdEventType(ctx.reportEventType) &&
        ctx.isResult &&
        ctx.isInWork &&
        ctx.isPlanned &&
        ctx.isDealFlow &&
        !ctx.isPostSale &&
        !ctx.isTmcMode
    );
}

/** Записи «состоялся», на которые встаёт «Взят в работу». */
export type TakenToWorkScenario = Extract<
    KpiScenario,
    'report' | 'presentation_done'
>;

/**
 * На какую запись «состоялся» этого отчёта встаёт «Взят в работу» — ровно
 * одна на отчёт: запись о самом событии отчёта (звонок, ХО, в т. ч. со
 * спонтанной презентацией), а у отчёта о проведённой презентации, где
 * такой записи нет, — «Презентация состоялась». Ни той ни другой — null.
 */
export function takenToWorkRecordScenario(
    ctx: EventReportContext,
): TakenToWorkScenario | null {
    if (
        ctx.reportEventType !== null &&
        ctx.reportEventType !== EVENT_REPORT_EVENT_TYPE.presentation
    ) {
        return 'report';
    }
    return ctx.isPresentationDone && !ctx.isTmcMode
        ? 'presentation_done'
        : null;
}

/**
 * Нужна ли история компании для «Взят в работу» (решение владельца
 * 17.12.2026): результативный отчёт по компании (звонок или проведённая
 * презентация) с назначенным следующим шагом, у которого есть запись
 * «состоялся» ({@link takenToWorkRecordScenario}). Холодная работа уже
 * получает признак по старому правилу — история ей не нужна. Постпродажа и
 * режим ТМЦ — без признака.
 */
export function wantsTakenToWorkHistory(ctx: EventReportContext): boolean {
    return (
        ctx.entityType === EEventReportEntityType.COMPANY &&
        ctx.isResult &&
        ctx.isPlanned &&
        !ctx.isFinalOutcome &&
        ctx.isDealFlow &&
        !ctx.isPostSale &&
        !ctx.isTmcMode &&
        takenToWorkRecordScenario(ctx) !== null &&
        !isTakenToWorkReport(ctx)
    );
}

/**
 * Отчёт назначает «Звонок по решению» по сделке: план этого типа (не
 * перенос), работа продолжается, сделки ведёт отчёт. Постпродажа и режим
 * ТМЦ — без признака «На решение».
 */
export function isDecisionCallPlan(ctx: EventReportContext): boolean {
    return (
        ctx.isPlanned &&
        !ctx.isExpired &&
        ctx.planEventType === EVENT_REPORT_EVENT_TYPE.hot &&
        !ctx.isFinalOutcome &&
        ctx.isDealFlow &&
        !ctx.isPostSale &&
        !ctx.isTmcMode
    );
}

/**
 * Тип события, о котором запись: признаки отмечены про СОСТОЯВШЕЕСЯ событие
 * отчёта. План — следующее событие, ручные признаки на него не переносятся
 * (null); уникальные презентации — копии записей, признаки едут с ними.
 */
function recordEventType(
    ctx: EventReportContext,
    scenario: KpiScenario,
): EventReportEventType | null {
    switch (scenario) {
        case 'report':
            return ctx.reportEventType;
        case 'unplanned_presentation_plan':
        case 'presentation_done':
            return 'presentation';
        case 'final':
            return ctx.reportEventType ?? ctx.planEventType;
        case 'plan':
        case 'unique':
            return null;
    }
}

/**
 * Признаки копии записи — уникальной презентации: ручные едут с копией,
 * автоматические — нет (на отчёт один «Взят в работу», копия «Презентация
 * состоялась» его не дублирует). Ничего не осталось — undefined.
 */
export function uniqueRecordTags(
    tags: readonly string[] | undefined,
): string[] | undefined {
    const manual = (tags ?? []).filter(tag => !isAutoEventTagCode(tag));
    return manual.length ? manual : undefined;
}

/**
 * Обычные (ручные) признаки записи: отмеченные в `report.tags`, из
 * каталога и подходящие типу события записи — как на проде. На финале
 * (продажа и отказ) признаки с типом `sale` не пишутся из report.tags:
 * источник продажи на финале — только выбранное в `sale.sources`, иначе
 * «источники продажи» записи читались бы неоднозначно.
 */
function manualRecordTags(
    ctx: EventReportContext,
    scenario: KpiScenario,
): string[] {
    const eventType = recordEventType(ctx, scenario);
    if (!eventType) return [];
    const chosen = new Set(ctx.dto.report?.tags ?? []);
    const isFinal = scenario === 'final';
    return eventSignTags(ctx.kpiSigns.tagCatalog)
        .filter(
            tag =>
                chosen.has(tag.code) &&
                eventTagAppliesTo(tag, eventType) &&
                !(isFinal && isSaleSourceTag(tag)),
        )
        .map(tag => tag.code);
}

/**
 * Источники продажи на записи: только на финальной записи «Продажа» и без
 * гейта по типу события (у быстрого итога без дела типа нет, а источник
 * обязан доехать) — из `sale.sources`, в порядке каталога. Звонок,
 * презентация и план их не несут.
 */
function saleSourceRecordTags(
    ctx: EventReportContext,
    scenario: KpiScenario,
): string[] {
    return scenario === 'final' ? reportSaleSources(ctx) : [];
}

/**
 * Коды признаков записи: обычные признаки ({@link manualRecordTags}),
 * источники продажи на финале продажи ({@link saleSourceRecordTags}) плюс
 * автоматические: «Взят в работу» на одной записи «состоялся» отчёта
 * ({@link takenToWorkRecordScenario}; холодная работа или компания, новая
 * для менеджера по истории) и «На решение» на записи
 * плана «Звонок по решению» (первый в заходе по истории сделки). Нет ни
 * одного — undefined, поле не пишется.
 */
export function kpiRecordTags(
    ctx: EventReportContext,
    scenario: KpiScenario,
    action: EventActionCode,
): string[] | undefined {
    const tags = [
        ...manualRecordTags(ctx, scenario),
        ...saleSourceRecordTags(ctx, scenario),
    ];
    const history = ctx.kpiSigns.history;
    if (
        action === 'done' &&
        scenario === takenToWorkRecordScenario(ctx) &&
        (isTakenToWorkReport(ctx) || history?.takenToWork === true)
    ) {
        tags.push(AUTO_EVENT_TAG_CODE.takenToWork);
    }
    if (
        scenario === 'plan' &&
        action === 'plan' &&
        history?.sentToDecision === true &&
        isDecisionCallPlan(ctx)
    ) {
        tags.push(AUTO_EVENT_TAG_CODE.sentToDecision);
    }
    return tags.length ? [...new Set(tags)] : undefined;
}
