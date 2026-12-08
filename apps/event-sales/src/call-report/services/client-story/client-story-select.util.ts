import type { SalesListRecord } from '@lib/portal-lib/pbx/pbx-sales-list-reader';
import type { ETimeZone } from '@lib/shared/lib/date';
import {
    EnumSalesKpiEventAction,
    EnumSalesKpiEventType,
} from '@lib/portal-lib/pbx/pbx-sales-kpi-list/type/pbx-sales-kpi-list.enum';
import { PBX_SALES_KPI_LIST_FIELD_CODES } from '@lib/portal-lib/pbx/pbx-sales-kpi-list/type/pbx-sales-kpi-list-field.type';
import {
    CLIENT_STORY_DAYS,
    CLIENT_STORY_ITEM_COMMENT_MAX,
    CLIENT_STORY_LIMIT,
    CLIENT_STORY_PLAN_GAP_MS,
    CLIENT_STORY_REPORT_COMMENT_MAX,
    type CallPassportCallReport,
    type CallPassportOrigin,
    type CallPassportStoryItem,
} from './client-story.types';
import {
    listDateLabel,
    listDateTimeLabel,
    recordMoment,
    recordTimeRaw,
} from '@lib/call-lib/call-report/services/call-list-date.util';

/**
 * Выбор записей списков отчётности для истории клиента — чистые функции
 * без Битрикса.
 *
 * Запись ЭТОГО звонка — не план, а отчёт: действие есть и оно не
 * «Запланирован», запись сделана не раньше начала звонка (менеджер
 * отчитывается после разговора) и не позже суток с запасом; из таких —
 * самая ранняя (более поздние — отчёты о следующих звонках). Ответственный
 * записи, если он известен и не совпал с владельцем звонка, — чужая
 * запись. `rankCallListRecords` раскладки связей для этого не подходит: он
 * выбирает ближайшую по времени запись любого действия, и план, записанный
 * через секунду после отчёта, или вечерний план накануне для него так же
 * хороши, как отчёт.
 */

const DAY_MS = 24 * 60 * 60_000;
/** Отчёт о звонке — не позже суток с запасом на пояс после начала звонка. */
const REPORT_MAX_DELAY_MS = 30 * 60 * 60_000;

/** Проведённая презентация в записи списка: типы события и действие. */
const PRESENTATION_EVENT_TYPES: readonly string[] = [
    EnumSalesKpiEventType.presentation,
    EnumSalesKpiEventType.presentation_uniq,
    EnumSalesKpiEventType.presentation_contact_uniq,
];
const DONE_ACTION: string = EnumSalesKpiEventAction.done;
const PLAN_ACTION: string = EnumSalesKpiEventAction.plan;

/** Текст в одну строку с обрезкой; пусто — null. */
export function clipText(
    raw: string | null | undefined,
    max: number,
): string | null {
    if (typeof raw !== 'string') return null;
    const text = raw.replace(/\s+/g, ' ').trim();
    if (!text) return null;
    return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** Комментарий менеджера записи (поле manager_comment). */
function commentOf(record: SalesListRecord, max: number): string | null {
    const field = record.fields.find(
        item => item.code === PBX_SALES_KPI_LIST_FIELD_CODES.manager_comment,
    );
    return clipText(field?.value, max);
}

const isPlan = (record: SalesListRecord): boolean =>
    record.eventActionCode === PLAN_ACTION;

/** Запись — проведённая презентация. */
export const isPresentationDone = (record: SalesListRecord): boolean =>
    record.eventActionCode === DONE_ACTION &&
    PRESENTATION_EVENT_TYPES.includes(record.eventTypeCode ?? '');

/** Вход выбора записи этого звонка. */
export interface CallReportSelectInput {
    records: readonly SalesListRecord[];
    /** Начало звонка (мс). */
    callAt: number;
    /** Владелец звонка из телефонии; нет — не сверяется. */
    callerId?: string | number | null;
    /** Пояс портала: даты списка без пояса — его часы. */
    portalTz: ETimeZone;
}

/** Выбранные записи: отчёт о звонке и план, записанный следом. */
export interface CallReportSelection {
    report: SalesListRecord | null;
    plan: SalesListRecord | null;
}

/** Запись этого звонка и план следующего события за ней. */
export function selectCallReport(
    input: CallReportSelectInput,
): CallReportSelection {
    const foreign = (record: SalesListRecord): boolean =>
        Boolean(
            input.callerId &&
                record.responsibleId &&
                String(record.responsibleId) !== String(input.callerId),
        );
    const timed = input.records
        .map(record => ({
            record,
            at: recordMoment(record, input.portalTz),
        }))
        .filter(
            (item): item is { record: SalesListRecord; at: number } =>
                item.at !== null,
        );
    const report = timed
        .filter(
            item =>
                item.record.eventActionCode !== null &&
                !isPlan(item.record) &&
                item.at >= input.callAt &&
                item.at - input.callAt <= REPORT_MAX_DELAY_MS &&
                !foreign(item.record),
        )
        .sort((a, b) => a.at - b.at)[0];
    if (!report) return { report: null, plan: null };
    const plan = timed
        .filter(
            item =>
                isPlan(item.record) &&
                item.record.id !== report.record.id &&
                item.at >= report.at &&
                item.at - report.at <= CLIENT_STORY_PLAN_GAP_MS,
        )
        .sort((a, b) => a.at - b.at)[0];
    return { report: report.record, plan: plan?.record ?? null };
}

/** Запись этого звонка для паспорта; отчёта нет — undefined. */
export function toCallReport(
    selection: CallReportSelection,
): CallPassportCallReport | undefined {
    const { report, plan } = selection;
    if (!report) return undefined;
    return {
        eventType: report.eventTypeName,
        action: report.eventActionName,
        comment: commentOf(report, CLIENT_STORY_REPORT_COMMENT_MAX),
        at: listDateTimeLabel(recordTimeRaw(report)),
        ...(plan
            ? {
                  nextPlan: {
                      eventType: plan.eventTypeName,
                      title: clipText(plan.name, CLIENT_STORY_ITEM_COMMENT_MAX),
                      date: listDateLabel(plan.planDate),
                  },
              }
            : {}),
    };
}

/** Запись хронологии с моментом. */
interface TimedRecord {
    record: SalesListRecord;
    at: number;
}

/**
 * Записи хронологии до звонка: не позже начала звонка и не раньше
 * {@link CLIENT_STORY_DAYS} дней до него, без записей `exclude` (отчёт и
 * план этого звонка); новые первыми. Даты списка без пояса — часы портала
 * `portalTz`.
 */
export function storyRecordsBefore(
    records: readonly SalesListRecord[],
    callAt: number,
    portalTz: ETimeZone,
    exclude: readonly (SalesListRecord | null)[] = [],
): TimedRecord[] {
    const excluded = new Set(exclude.filter(Boolean).map(record => record?.id));
    const from = callAt - CLIENT_STORY_DAYS * DAY_MS;
    return records
        .filter(record => !excluded.has(record.id))
        .map(record => ({ record, at: recordMoment(record, portalTz) }))
        .filter(
            (item): item is TimedRecord =>
                item.at !== null && item.at < callAt && item.at >= from,
        )
        .sort((a, b) => b.at - a.at);
}

/** Хронология паспорта: не больше {@link CLIENT_STORY_LIMIT} записей. */
export function toStoryItems(
    before: readonly TimedRecord[],
): CallPassportStoryItem[] {
    return before.slice(0, CLIENT_STORY_LIMIT).map(({ record }) => ({
        date: listDateLabel(recordTimeRaw(record)),
        eventType: record.eventTypeName,
        action: record.eventActionName,
        comment: commentOf(record, CLIENT_STORY_ITEM_COMMENT_MAX),
    }));
}

/** Первое (самое старое) событие хронологии с названием типа. */
export function toOrigin(
    before: readonly TimedRecord[],
): CallPassportOrigin | undefined {
    const first = [...before]
        .reverse()
        .find(item => Boolean(item.record.eventTypeName));
    if (!first?.record.eventTypeName) return undefined;
    return {
        eventType: first.record.eventTypeName,
        date: listDateLabel(recordTimeRaw(first.record)),
    };
}

/**
 * Последняя проведённая презентация в хронологии: найдена — её дата
 * («ДД.ММ.ГГГГ» или null без даты), нет — undefined.
 */
export function lastPresentationDate(
    before: readonly TimedRecord[],
): string | null | undefined {
    const found = before.find(item => isPresentationDone(item.record));
    if (!found) return undefined;
    return listDateLabel(recordTimeRaw(found.record));
}
