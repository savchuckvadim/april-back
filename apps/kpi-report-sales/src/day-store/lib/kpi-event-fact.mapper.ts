/**
 * Сырой элемент lists.element.get → строка хранилища показателей по дням.
 *
 * Значения свойств вынимаются общими помощниками (shared), выпадающие
 * списки — по bitrixId пункта в СЫРОЙ код (тот же, что в колонках отчёта);
 * id, которого нет в слепке портала, пишется как `#<bitrixId>` — после
 * обновления слепка счёт сводит его с пунктом без перечитки. Время события
 * — местное время портала как есть: день и час — его части, без пересчёта
 * поясов. Запись без даты события (или с мусорной, год < 2000) не пишется;
 * без типа или действия — пишется с пустым кодом. Беды считаются.
 *
 * В строку идут только даты, коды и номера: название, комментарий, NAME и
 * другие тексты записи не читаются. Тип клиента и признаки — строки записи,
 * поэтому берутся только похожие на код (иначе — нет значения): текст,
 * набранный руками, в хранилище не попадёт.
 */
import type { KpiEventFactInput } from '@lib/kpi-day-store';
import { isEventTagCode } from '@lib/portal-lib/store/app-settings';
import {
    firstScalar,
    listElementValue,
    normalizeBitrixDateTime,
    scalarsOf,
    type ListElementField,
} from '../../shared/lib/list-element-value.util';
import type { ListElementRow } from '../../shared/lib/list-elements-batch.util';
import {
    DAY_STORE_CLIENT_TYPE_LIMIT,
    DAY_STORE_CODE_LIMIT,
    DAY_STORE_MIN_EVENT_YEAR,
    DAY_STORE_RECORD_CODE_PATTERN,
    DAY_STORE_UNKNOWN_ITEM_PREFIX,
} from '../constants/day-store.const';
import { resolveCrmBindings } from './day-store-crm-refs.util';
import type { DayStoreListFields } from './day-store-list-fields.util';

/** Что не так с записью: без типа/действия — пишется, без id/даты — нет. */
export const DAY_STORE_ROW_ISSUES = {
    noType: 'noType',
    noAction: 'noAction',
    noDate: 'noDate',
    noId: 'noId',
} as const;
export type DayStoreRowIssue =
    (typeof DAY_STORE_ROW_ISSUES)[keyof typeof DAY_STORE_ROW_ISSUES];

export interface DayStoreMapResult {
    /** Строка хранилища; null — запись не пишется (нет id или даты). */
    fact: KpiEventFactInput | null;
    issues: DayStoreRowIssue[];
}

/** Обрезать до длины колонки; пусто — null. */
const clip = (value: string | null, limit: number): string | null =>
    value ? value.slice(0, limit) : null;

/** Код пункта по id из записи: сырой код слепка или `#<id>`; нет значения — null. */
function codeOf(
    row: ListElementRow,
    field: ListElementField | undefined,
    codes: ReadonlyMap<string, string>,
): string | null {
    const id = firstScalar(listElementValue(row, field));
    if (id === null) return null;
    return clip(
        codes.get(id) ?? `${DAY_STORE_UNKNOWN_ITEM_PREFIX}${id}`,
        DAY_STORE_CODE_LIMIT,
    );
}

/** Положительное целое из значения; иначе null. */
function positiveInt(raw: unknown): number | null {
    const value = Number(firstScalar(raw));
    return Number.isInteger(value) && value > 0 ? value : null;
}

/** Дата `YYYY-MM-DD HH:mm:ss` из значения; нет или год < 2000 — null. */
function dateTimeOf(raw: unknown): string | null {
    const value = normalizeBitrixDateTime(firstScalar(raw));
    if (!value) return null;
    return Number(value.slice(0, 4)) >= DAY_STORE_MIN_EVENT_YEAR ? value : null;
}

/** Тип клиента: только код (латиница, цифры, `_`) не длиннее колонки; иначе null. */
function clientTypeOf(raw: unknown): string | null {
    const value = firstScalar(raw);
    return value !== null &&
        value.length <= DAY_STORE_CLIENT_TYPE_LIMIT &&
        DAY_STORE_RECORD_CODE_PATTERN.test(value)
        ? value
        : null;
}

/** `YYYY-MM-DD HH:mm:ss` → день и час. */
const dayOf = (dateTime: string): string => dateTime.slice(0, 10);
const hourOf = (dateTime: string): number => Number(dateTime.slice(11, 13));

export function mapListElementToFact(
    row: ListElementRow,
    fields: DayStoreListFields,
): DayStoreMapResult {
    const elementId = positiveInt(row.ID);
    if (elementId === null) {
        return { fact: null, issues: [DAY_STORE_ROW_ISSUES.noId] };
    }
    const eventAt = dateTimeOf(listElementValue(row, fields.eventDate));
    if (!eventAt) {
        return { fact: null, issues: [DAY_STORE_ROW_ISSUES.noDate] };
    }

    const { items } = fields;
    const eventType = codeOf(row, fields.eventType, items.eventType);
    const eventAction = codeOf(row, fields.eventAction, items.eventAction);
    const issues: DayStoreRowIssue[] = [];
    if (eventType === null) issues.push(DAY_STORE_ROW_ISSUES.noType);
    if (eventAction === null) issues.push(DAY_STORE_ROW_ISSUES.noAction);

    const planAt = dateTimeOf(listElementValue(row, fields.planDate));
    const bindings = resolveCrmBindings(
        scalarsOf(listElementValue(row, fields.crm)),
        listElementValue(row, fields.crmCompany),
        listElementValue(row, fields.crmContact),
    );

    return {
        fact: {
            elementId,
            eventAt,
            eventDay: dayOf(eventAt),
            eventHour: hourOf(eventAt),
            planAt,
            planDay: planAt ? dayOf(planAt) : null,
            responsibleId: positiveInt(
                listElementValue(row, fields.responsible),
            ),
            eventType: eventType ?? '',
            eventAction: eventAction ?? '',
            workStatus: codeOf(row, fields.workStatus, items.workStatus),
            resultStatus: codeOf(row, fields.resultStatus, items.resultStatus),
            noresultReason: codeOf(
                row,
                fields.noresultReason,
                items.noresultReason,
            ),
            failReason: codeOf(row, fields.failReason, items.failReason),
            clientType: clientTypeOf(listElementValue(row, fields.clientType)),
            tags: scalarsOf(listElementValue(row, fields.tags)).filter(
                isEventTagCode,
            ),
            ...bindings,
        },
        issues,
    };
}
