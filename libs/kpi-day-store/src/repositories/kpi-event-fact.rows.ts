/**
 * Строки kpi_event_facts: что пишется, как собирается строка для вставки и
 * обновления, отпечаток для записи по разнице и чтение для счёта. Сборка
 * данных — только здесь (id генерируется в одном месте — `toCreateRow`;
 * на id ничто не опирается, ключ записи — портал + elementId).
 */
import { randomUUID } from 'crypto';
import type { Prisma } from 'generated/prisma';
import {
    dbToIsoDay,
    dbToLocalDateTime,
    isoDayToDb,
    localDateTimeToDb,
} from '../lib/kpi-db-date.util';
import type {
    KpiEventFactInput,
    KpiEventFactRecord,
} from '../types/kpi-event-fact.type';

/** Записываемые поля строки (без id, портала и момента загрузки). */
export interface KpiEventFactWritten {
    elementId: bigint;
    eventAt: Date;
    eventDay: Date;
    eventHour: number;
    planAt: Date | null;
    planDay: Date | null;
    responsibleId: number | null;
    eventType: string;
    eventAction: string;
    workStatus: string | null;
    resultStatus: string | null;
    noresultReason: string | null;
    failReason: string | null;
    clientType: string | null;
    tags: string[];
    companyId: number | null;
    dealId: number | null;
    leadId: number | null;
    contactId: number | null;
}

/** Что читается из лежащей строки для сравнения: ключ и записываемые поля. */
export const STORED_SELECT = {
    elementId: true,
    eventAt: true,
    eventDay: true,
    eventHour: true,
    planAt: true,
    planDay: true,
    responsibleId: true,
    eventType: true,
    eventAction: true,
    workStatus: true,
    resultStatus: true,
    noresultReason: true,
    failReason: true,
    clientType: true,
    tags: true,
    companyId: true,
    dealId: true,
    leadId: true,
    contactId: true,
} as const satisfies Prisma.KpiEventFactSelect;

export type StoredRow = Prisma.KpiEventFactGetPayload<{
    select: typeof STORED_SELECT;
}>;

/** Что читается для счёта отчёта. */
export const RECORD_SELECT = {
    elementId: true,
    eventAt: true,
    eventDay: true,
    planDay: true,
    responsibleId: true,
    eventType: true,
    eventAction: true,
    clientType: true,
    tags: true,
    companyId: true,
    leadId: true,
    dealId: true,
} as const satisfies Prisma.KpiEventFactSelect;

type RecordRow = Prisma.KpiEventFactGetPayload<{
    select: typeof RECORD_SELECT;
}>;

/** Json-колонка признаков → коды строками; мусор — пусто. */
export function tagsOf(value: Prisma.JsonValue | null): string[] {
    return Array.isArray(value)
        ? value.filter((tag): tag is string => typeof tag === 'string')
        : [];
}

/** Прочитанная запись → записываемые поля (местное время — без сдвига пояса). */
export function toWritten(fact: KpiEventFactInput): KpiEventFactWritten {
    return {
        elementId: BigInt(fact.elementId),
        eventAt: localDateTimeToDb(fact.eventAt),
        eventDay: isoDayToDb(fact.eventDay),
        eventHour: fact.eventHour,
        planAt: fact.planAt ? localDateTimeToDb(fact.planAt) : null,
        planDay: fact.planDay ? isoDayToDb(fact.planDay) : null,
        responsibleId: fact.responsibleId,
        eventType: fact.eventType,
        eventAction: fact.eventAction,
        workStatus: fact.workStatus,
        resultStatus: fact.resultStatus,
        noresultReason: fact.noresultReason,
        failReason: fact.failReason,
        clientType: fact.clientType,
        tags: [...fact.tags],
        companyId: fact.companyId,
        dealId: fact.dealId,
        leadId: fact.leadId,
        contactId: fact.contactId,
    };
}

/** Лежащая строка → записываемые поля. */
export function storedToWritten(row: StoredRow): KpiEventFactWritten {
    return { ...row, tags: tagsOf(row.tags) };
}

const isoOrNull = (value: Date | null): string | null =>
    value ? value.toISOString() : null;

/**
 * Отпечаток строки: все записываемые поля в фиксированном порядке (без id
 * и syncedAt). Совпал — строка не изменилась, в базу не пишется.
 */
export function fingerprintOf(row: KpiEventFactWritten): string {
    return JSON.stringify([
        row.eventAt.toISOString(),
        row.eventDay.toISOString(),
        row.eventHour,
        isoOrNull(row.planAt),
        isoOrNull(row.planDay),
        row.responsibleId,
        row.eventType,
        row.eventAction,
        row.workStatus,
        row.resultStatus,
        row.noresultReason,
        row.failReason,
        row.clientType,
        row.tags,
        row.companyId,
        row.dealId,
        row.leadId,
        row.contactId,
    ]);
}

/** Строка для createMany — единственное место генерации id. */
export function toCreateRow(
    portalId: bigint,
    row: KpiEventFactWritten,
    syncedAt: Date,
): Prisma.KpiEventFactCreateManyInput {
    return { id: randomUUID(), portalId, ...row, syncedAt };
}

/**
 * Данные обновления изменившейся строки (ключ — портал + elementId; сам
 * elementId пишется тем же значением).
 */
export function toUpdateData(
    row: KpiEventFactWritten,
    syncedAt: Date,
): Prisma.KpiEventFactUpdateInput {
    return { ...row, syncedAt };
}

/** Строка для счёта отчёта. */
export function toRecord(row: RecordRow): KpiEventFactRecord {
    return {
        elementId: Number(row.elementId),
        eventAt: dbToLocalDateTime(row.eventAt),
        eventDay: dbToIsoDay(row.eventDay),
        planDay: row.planDay ? dbToIsoDay(row.planDay) : null,
        responsibleId: row.responsibleId,
        eventType: row.eventType,
        eventAction: row.eventAction,
        clientType: row.clientType,
        tags: tagsOf(row.tags),
        companyId: row.companyId,
        leadId: row.leadId,
        dealId: row.dealId,
    };
}
