import {
    AUTO_EVENT_TAG_CODE,
    EventTagDefinition,
    eventTagAppliesTo,
} from '@lib/portal-lib/store/app-settings/lib/event-tags.const';
import { ClientTypeCode } from '../../../client-type/lib/client-type.const';
import { clientTypeSnapshot } from '../../../client-type/lib/client-type-snapshot';
import {
    EventActionCode,
    EventReportEventType,
    isColdEventType,
} from '../../types/event-report.event-codes';
import type { EventReportContext } from '../context/event-report.context';
import type { KpiScenario } from './event-report-kpi-payload.builder';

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
 * Коды признаков записи: отмеченные менеджером (только из каталога портала
 * и только если тип события записи входит в `types` признака) плюс
 * автоматический «Взят в работу» на записи «состоялся» холодного события.
 * Нет ни одного — undefined, поле не пишется.
 */
export function kpiRecordTags(
    ctx: EventReportContext,
    scenario: KpiScenario,
    action: EventActionCode,
): string[] | undefined {
    const eventType = recordEventType(ctx, scenario);
    const chosen = new Set(ctx.dto.report?.tags ?? []);
    const tags = eventType
        ? ctx.kpiSigns.tagCatalog
              .filter(
                  tag =>
                      chosen.has(tag.code) && eventTagAppliesTo(tag, eventType),
              )
              .map(tag => tag.code)
        : [];
    if (
        scenario === 'report' &&
        action === 'done' &&
        isTakenToWorkReport(ctx)
    ) {
        tags.push(AUTO_EVENT_TAG_CODE.takenToWork);
    }
    return tags.length ? tags : undefined;
}
