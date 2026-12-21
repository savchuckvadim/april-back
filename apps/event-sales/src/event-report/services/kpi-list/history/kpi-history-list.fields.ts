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
import { KPI_HISTORY_CODES } from './kpi-history.rules';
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

/** Поля списка, без которых историю не прочитать точно. */
interface HistoryFields {
    crm: IField;
    responsible: IField;
    eventDate: IField;
    eventType: IField;
    eventAction: IField;
    /** Без статуса работы отказ виден только по карточке компании. */
    workStatus?: IField;
}

/** bitrixId пунктов, по которым фильтруются выборки истории. */
interface HistoryItemIds {
    done: string | number;
    plan: string | number;
    refineType: string | number;
    decisionType: string | number;
}

/** Фильтр команды `lists.element.get`: ключ свойства → значение. */
export type KpiHistoryFilter = Record<
    string,
    string | number | (string | number)[]
>;

/** Слепок списка для истории: поля или чего в нём не хватает. */
export interface KpiHistoryFieldsCheck {
    fields: KpiHistoryListFields | null;
    /** Чего нет в слепке (для журнала); пусто — всё на месте. */
    missing: string[];
}

const positiveInt = (raw: string | null): number | null => {
    const value = Number(raw);
    return Number.isInteger(value) && value > 0 ? value : null;
};

/** Код пункта без приставки списка (`sales_kpi_xo` → `xo`). */
const shortCodeOf = (list: IPBXList, code: unknown): string => {
    const prefix = `${list.group}_${list.type}_`;
    const text = String(code);
    return text.startsWith(prefix) ? text.slice(prefix.length) : text;
};

/** bitrixId пункта по коду; нет пункта — undefined. */
const itemIdOf = (
    list: IPBXList,
    field: IField | undefined,
    code: string,
): string | number | undefined =>
    field?.items?.find(item => shortCodeOf(list, item.code) === code)?.bitrixId;

/**
 * Поля списка «ОП KPI» для истории клиента: точные фильтры команд (по
 * привязке, ответственному, дате, действию и типу), состав select и разбор
 * строки ответа в {@link KpiHistoryRecord}. Коды полей и пунктов — из
 * типизации списка (pbx-typing), id — из слепка портала.
 *
 * Слепок проверяется целиком заранее ({@link inspect}): нет списка, поля
 * привязки, «Признаков события», ответственного, даты, типа или действия
 * либо нужного пункта («состоялся», «план», «Звонок», «Звонок по решению»)
 * — истории нет: неточная выборка дала бы ложный признак.
 */
export class KpiHistoryListFields {
    private constructor(
        private readonly list: IPBXList,
        private readonly fields: HistoryFields,
        private readonly ids: HistoryItemIds,
    ) {}

    static inspect(portal: PortalModel): KpiHistoryFieldsCheck {
        const list = portal.getListByCode(SALES_LIST_CODES.kpi);
        if (!list?.bitrixId) {
            return { fields: null, missing: ['список «ОП KPI»'] };
        }
        const field = (code: string): IField | undefined =>
            portal.getIdByCodeFieldList(list, code);
        const found = {
            crm: field(FIELD.crm),
            tags: field(FIELD.tags),
            responsible: field(FIELD.responsible),
            eventDate: field(FIELD.event_date),
            eventType: field(FIELD.event_type),
            eventAction: field(FIELD.event_action),
        };
        const ids = {
            done: itemIdOf(list, found.eventAction, KPI_HISTORY_CODES.done),
            plan: itemIdOf(list, found.eventAction, KPI_HISTORY_CODES.plan),
            refineType: itemIdOf(
                list,
                found.eventType,
                KPI_HISTORY_CODES.refineType,
            ),
            decisionType: itemIdOf(
                list,
                found.eventType,
                KPI_HISTORY_CODES.decisionType,
            ),
        };
        const missing = [
            ...Object.entries(found)
                .filter(([, value]) => !value)
                .map(([name]) => `поле ${name}`),
            ...Object.entries(ids)
                .filter(([, value]) => value === undefined)
                .map(([name]) => `пункт ${name}`),
        ];
        const { crm, responsible, eventDate, eventType, eventAction } = found;
        const { done, plan, refineType, decisionType } = ids;
        if (
            missing.length ||
            !crm ||
            !responsible ||
            !eventDate ||
            !eventType ||
            !eventAction ||
            done === undefined ||
            plan === undefined ||
            refineType === undefined ||
            decisionType === undefined
        ) {
            return { fields: null, missing };
        }
        return {
            fields: new KpiHistoryListFields(
                list,
                {
                    crm,
                    responsible,
                    eventDate,
                    eventType,
                    eventAction,
                    workStatus: field(FIELD.op_work_status),
                },
                { done, plan, refineType, decisionType },
            ),
            missing: [],
        };
    }

    /** Поля истории; слепок неполный — null (см. {@link inspect}). */
    static from(portal: PortalModel): KpiHistoryListFields | null {
        return KpiHistoryListFields.inspect(portal).fields;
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
        return {
            [`=${listFilterKey(this.fields.responsible)}`]: String(userId),
        };
    }

    /** Дата события позже дня (`YYYY-MM-DD`). */
    dateAfterFilter(isoDay: string): KpiHistoryFilter {
        return { [`>${listFilterKey(this.fields.eventDate)}`]: isoDay };
    }

    /** Действие «состоялся». */
    doneFilter(): KpiHistoryFilter {
        return this.actionFilter([this.ids.done]);
    }

    /** Действие «план». */
    planFilter(): KpiHistoryFilter {
        return this.actionFilter([this.ids.plan]);
    }

    /** Типы «Звонок» (в т. ч. доработка) и «Звонок по решению». */
    planTypesFilter(): KpiHistoryFilter {
        return this.typeFilter([this.ids.refineType, this.ids.decisionType]);
    }

    /** Тип «Звонок по решению». */
    decisionTypeFilter(): KpiHistoryFilter {
        return this.typeFilter([this.ids.decisionType]);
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

    private actionFilter(ids: (string | number)[]): KpiHistoryFilter {
        return { [`=${listFilterKey(this.fields.eventAction)}`]: ids };
    }

    private typeFilter(ids: (string | number)[]): KpiHistoryFilter {
        return { [`=${listFilterKey(this.fields.eventType)}`]: ids };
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
        const short = shortCodeOf(this.list, entry.code);
        return known.find(candidate => candidate === short) ?? null;
    }
}
