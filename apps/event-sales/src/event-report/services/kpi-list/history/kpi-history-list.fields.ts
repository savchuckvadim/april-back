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

/** Сырое значение свойства → первый скаляр ({id: value} у Битрикса — значение). */
const firstScalar = (raw: unknown): string | null => {
    if (raw == null) return null;
    if (Array.isArray(raw)) {
        for (const entry of raw) {
            const value = firstScalar(entry);
            if (value) return value;
        }
        return null;
    }
    if (typeof raw === 'object') return firstScalar(Object.values(raw));
    if (typeof raw === 'string' || typeof raw === 'number') {
        const text = String(raw).trim();
        return text || null;
    }
    return null;
};

const positiveInt = (raw: string | null): number | null => {
    const value = Number(raw);
    return Number.isInteger(value) && value > 0 ? value : null;
};

/** Ключ фильтра и select свойства — bitrixCamelId (канон SalesListReaderService). */
const filterKey = (field: IField): string =>
    field.bitrixCamelId || field.bitrixId;

/**
 * Поля списка «ОП KPI» для истории клиента: фильтр по привязке, состав
 * select и разбор строки ответа в {@link KpiHistoryRecord}. Коды полей и
 * пунктов — из типизации списка (pbx-typing), id — из слепка портала.
 * Нет списка или поля привязки — истории нет ({@link from} → null).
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
        if (!crm) return null;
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
    crmFilter(ref: string): Record<string, string> {
        return { [`=${filterKey(this.fields.crm)}`]: ref };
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
                .map(filterKey),
        ];
    }

    /** Строка ответа → запись; без id — null. */
    parse(
        item: Record<string, unknown>,
        dateTime: PBXDateTime,
    ): KpiHistoryRecord | null {
        const id = positiveInt(firstScalar(item.ID));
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
        return firstScalar(item[field.bitrixId] ?? item[field.bitrixCamelId]);
    }

    /**
     * Пункт выпадающего списка по значению (bitrixId пункта) → код; код с
     * приставкой списка (`sales_kpi_xo`) сводится к короткому. Неизвестный
     * пункт — null.
     */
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
        const prefix = `${this.list.group}_${this.list.type}_`;
        const code = String(entry.code);
        const short = code.startsWith(prefix)
            ? code.slice(prefix.length)
            : code;
        return known.find(candidate => candidate === short) ?? null;
    }
}
