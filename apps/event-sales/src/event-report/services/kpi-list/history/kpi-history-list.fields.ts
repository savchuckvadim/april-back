import type {
    IField,
    IPBXList,
} from '@lib/portal-lib/portal/interfaces/portal.interface';
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import type { PBXDateTime } from '@lib/portal-lib/pbx-domain/date/pbx-datetime';
import { SALES_LIST_CODES } from '@lib/portal-lib/pbx/pbx-sales-list-reader/type/sales-list-record.type';
import {
    PBX_SALES_KPI_LIST_FIELD_CODES,
    PBX_SALES_KPI_LIST_FIELD_ITEM_CODES,
} from '@lib/portal-lib/pbx/pbx-sales-kpi-list/type/pbx-sales-kpi-list-field.type';
import type {
    EventActionCode,
    EventTypeCode,
    OpWorkStatusCode,
} from '../../../types/event-report.event-codes';
import {
    firstListScalar,
    listFilterKey,
} from '../../../../shared/kpi-list-flow/lib/kpi-list-value.util';
import type { KpiHistoryRecord } from './kpi-history.types';

const FIELD = PBX_SALES_KPI_LIST_FIELD_CODES;
const ITEM = PBX_SALES_KPI_LIST_FIELD_ITEM_CODES;

const EVENT_TYPES = Object.values(ITEM.event_type) as readonly EventTypeCode[];
const EVENT_ACTIONS = Object.values(
    ITEM.event_action,
) as readonly EventActionCode[];
const WORK_STATUSES = Object.values(
    ITEM.op_work_status,
) as readonly OpWorkStatusCode[];

/** Поля списка, которые читают правила признаков. */
interface HistoryFields {
    crm: IField;
    responsible?: IField;
    eventDate?: IField;
    eventType?: IField;
    eventAction?: IField;
    workStatus?: IField;
}

/** Фильтр команды `lists.element.get`: ключ свойства → значение. */
export type KpiHistoryFilter = Record<
    string,
    string | number | (string | number)[]
>;

const positiveInt = (raw: string | null): number | null => {
    const value = Number(raw);
    return Number.isInteger(value) && value > 0 ? value : null;
};

/**
 * Поля списка «ОП KPI» для истории клиента: точные фильтры команд (по
 * привязке, ответственному, дате, действию и типу), состав select и разбор
 * строки ответа в {@link KpiHistoryRecord}. Коды полей и пунктов — из
 * типизации списка (pbx-typing), id — из слепка портала. Нет списка, поля
 * привязки или поля «Признаки события» (признак всё равно некуда
 * записать) — истории нет ({@link from} → null). Фильтр, который не
 * резолвится по слепку, пропускается — правила досчитывают по кодам.
 */
export class KpiHistoryListFields {
    private constructor(
        private readonly list: IPBXList,
        private readonly fields: HistoryFields,
    ) {}

    static from(portal: PortalModel): KpiHistoryListFields | null {
        const list = portal.getListByCode(SALES_LIST_CODES.kpi);
        if (!list?.bitrixId) return null;
        const field = (code: string): IField | undefined =>
            portal.getIdByCodeFieldList(list, code);
        const crm = field(FIELD.crm);
        if (!crm || !field(FIELD.tags)) return null;
        return new KpiHistoryListFields(list, {
            crm,
            responsible: field(FIELD.responsible),
            eventDate: field(FIELD.event_date),
            eventType: field(FIELD.event_type),
            eventAction: field(FIELD.event_action),
            workStatus: field(FIELD.op_work_status),
        });
    }

    get listId(): string {
        return String(this.list.bitrixId);
    }

    /**
     * Точное совпадение привязки (`=PROPERTY_N`): по индексу, без перебора
     * списка — на больших порталах иначе упирается в лимит метода.
     */
    crmFilter(ref: string): KpiHistoryFilter {
        return { [`=${listFilterKey(this.fields.crm)}`]: ref };
    }

    responsibleFilter(userId: number): KpiHistoryFilter {
        const field = this.fields.responsible;
        return field ? { [`=${listFilterKey(field)}`]: String(userId) } : {};
    }

    /** Дата события позже дня (`YYYY-MM-DD`). */
    dateAfterFilter(isoDay: string): KpiHistoryFilter {
        const field = this.fields.eventDate;
        return field ? { [`>${listFilterKey(field)}`]: isoDay } : {};
    }

    actionFilter(codes: readonly EventActionCode[]): KpiHistoryFilter {
        return this.itemFilter(this.fields.eventAction, codes);
    }

    typeFilter(codes: readonly EventTypeCode[]): KpiHistoryFilter {
        return this.itemFilter(this.fields.eventType, codes);
    }

    /** Только нужные свойства: ответ короче, батч легче. */
    select(): string[] {
        const { responsible, eventDate, eventType, eventAction, workStatus } =
            this.fields;
        return [
            'ID',
            'NAME',
            ...[responsible, eventDate, eventType, eventAction, workStatus]
                .filter((field): field is IField => !!field)
                .map(listFilterKey),
        ];
    }

    /** Строка ответа → запись; без id — null. */
    parse(
        item: Record<string, unknown>,
        dateTime: PBXDateTime,
    ): KpiHistoryRecord | null {
        const id = positiveInt(firstListScalar(item.ID));
        if (id === null) return null;
        const date = dateTime.fromField(
            this.value(item, this.fields.eventDate),
        );
        return {
            id,
            responsibleId: positiveInt(
                this.value(item, this.fields.responsible),
            ),
            at: date ? date.toDayjs().valueOf() : null,
            eventType: this.itemCode(item, this.fields.eventType, EVENT_TYPES),
            action: this.itemCode(item, this.fields.eventAction, EVENT_ACTIONS),
            workStatus: this.itemCode(
                item,
                this.fields.workStatus,
                WORK_STATUSES,
            ),
            title: typeof item.NAME === 'string' ? item.NAME : '',
        };
    }

    private value(
        item: Record<string, unknown>,
        field: IField | undefined,
    ): string | null {
        if (!field) return null;
        return firstListScalar(
            item[field.bitrixId] ?? item[field.bitrixCamelId],
        );
    }

    /** Код пункта без приставки списка (`sales_kpi_xo` → `xo`). */
    private shortCode(code: unknown): string {
        const prefix = `${this.list.group}_${this.list.type}_`;
        const text = String(code);
        return text.startsWith(prefix) ? text.slice(prefix.length) : text;
    }

    /** Фильтр по пунктам выпадающего списка (bitrixId); не резолвится — пусто. */
    private itemFilter(
        field: IField | undefined,
        codes: readonly string[],
    ): KpiHistoryFilter {
        const ids = (field?.items ?? [])
            .filter(item => codes.includes(this.shortCode(item.code)))
            .map(item => item.bitrixId);
        return field && ids.length ? { [`=${listFilterKey(field)}`]: ids } : {};
    }

    /** Пункт выпадающего списка по значению (bitrixId пункта) → код; чужой — null. */
    private itemCode<C extends string>(
        item: Record<string, unknown>,
        field: IField | undefined,
        known: readonly C[],
    ): C | null {
        const raw = this.value(item, field);
        if (!field || raw === null) return null;
        const entry = field.items?.find(
            candidate => String(candidate.bitrixId) === raw,
        );
        if (!entry) return null;
        const short = this.shortCode(entry.code);
        return known.find(candidate => candidate === short) ?? null;
    }
}
