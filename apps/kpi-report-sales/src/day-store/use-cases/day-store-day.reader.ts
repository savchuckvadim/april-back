import type { KpiEventFactInput } from '@lib/kpi-day-store';
import {
    loadListElements,
    type ListElementRow,
    type ListElementsApi,
    type PagedResult,
} from '../../digest/lib/digest-page-loader';
import { dayBounds } from '../../digest/lib/digest-period.util';
import { LISTS_ELEMENT_GET_METHOD } from '../../shared/constants/lists.const';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import { firstScalar } from '../../shared/lib/list-element-value.util';
import {
    DAY_STORE_BATCH_CONTEXT,
    DAY_STORE_ELEMENTS_CAP,
    DAY_STORE_TOP_UP_MAX_PORTIONS,
} from '../constants/day-store.const';
import {
    dayStoreSelectFields,
    type DayStoreListFields,
} from '../lib/day-store-list-fields.util';
import {
    DAY_STORE_ROW_ISSUES,
    mapListElementToFact,
    type DayStoreRowIssue,
} from '../lib/kpi-event-fact.mapper';
import { bitrixOperatingGuard } from '../lib/day-store-bitrix-limit.util';

/** Сколько записей с каждой бедой (для журнала). */
export type DayStoreIssueCounts = Record<DayStoreRowIssue, number>;

/** Прочитанный день: строки, объём по Битриксу, беды записей. */
export interface DayStoreDayRead {
    facts: KpiEventFactInput[];
    /** Сколько записей подходит под фильтр по данным Битрикса. */
    total: number;
    issues: DayStoreIssueCounts;
}

/** Что дочитать: новые элементы после id и правки с момента. */
export interface DayStoreUpdatesQuery {
    /**
     * Последний elementId портала в хранилище; записей портала нет — null:
     * часть новых элементов не читается (иначе — вся история списка), новые
     * элементы ловит окно правок (TIMESTAMP_X нового элемента — его создание).
     */
    afterId: number | null;
    /** С какого момента правки: МЕСТНОЕ время портала `DD.MM.YYYY HH:mm:ss`. */
    modifiedSinceLocal: string;
    /** С какого ID продолжать правки окна (позиция прошлого запуска; 0 — сначала). */
    modifiedStartAfter: number;
}

/** Часть дочитки: новые элементы или правки окна. */
export const DAY_STORE_UPDATES_PART = {
    added: 'added',
    modified: 'modified',
} as const;
export type DayStoreUpdatesPart =
    (typeof DAY_STORE_UPDATES_PART)[keyof typeof DAY_STORE_UPDATES_PART];

/** Где порция: часть и последний ID порции (позиция для продолжения). */
export interface DayStorePortionMeta {
    part: DayStoreUpdatesPart;
    lastId: number;
}

/** Итог дочитки: прочитано, беды, всё ли дочитано за отведённые порции. */
export interface DayStoreUpdatesRead {
    total: number;
    issues: DayStoreIssueCounts;
    portions: number;
    /** false — порции кончились, остальное — в следующий запуск. */
    complete: boolean;
    /** Сколько мс шли запросы части в Битрикс (без записи порций). */
    readMs: Record<DayStoreUpdatesPart, number>;
}

/** Порция дочитки (строки по возрастанию ID) — пишется сразу. */
export type DayStorePortionHandler = (
    facts: KpiEventFactInput[],
    meta: DayStorePortionMeta,
) => Promise<void>;

/** Поле фильтра «время изменения элемента» lists.element.get. */
const MODIFIED_AT_FIELD = 'TIMESTAMP_X';
/** Поле фильтра «id элемента». */
const ELEMENT_ID_FIELD = 'ID';

export const emptyDayStoreIssues = (): DayStoreIssueCounts => ({
    [DAY_STORE_ROW_ISSUES.noType]: 0,
    [DAY_STORE_ROW_ISSUES.noAction]: 0,
    [DAY_STORE_ROW_ISSUES.noDate]: 0,
    [DAY_STORE_ROW_ISSUES.noId]: 0,
});

const maxIdOf = (rows: readonly ListElementRow[], fallback: number): number =>
    rows.reduce(
        (max, row) => Math.max(max, Number(firstScalar(row.ID)) || 0),
        fallback,
    );

/** Часть дочитки: дополнительный фильтр и с какого id начинать. */
interface UpdatesPart {
    part: DayStoreUpdatesPart;
    filter: Record<string, unknown>;
    startAfter: number;
}

/**
 * Чтение записей «ОП KPI» для хранилища. Полный день: все элементы
 * портала с датой события `>=` начала дня и `<` начала следующего (каждая
 * запись ровно в одном дне); total больше предела — ошибка по первой
 * странице, без выкачки. Дочитка: новые элементы `>ID` и правки
 * `>=TIMESTAMP_X` (только по записям `<=ID` хранилища на старте запуска)
 * порциями по ID по возрастанию. Батчи — на ТОМ ЖЕ
 * инстансе api. `time.operating` первой страницы — под контролем (лимит
 * времени метода). НЕ Injectable: инстанс api портала — параметр.
 */
export class DayStoreDayReader {
    constructor(
        private readonly api: ListElementsApi,
        private readonly fields: DayStoreListFields,
        /** Фоновая загрузка: ждать сброса окна лимита Битрикса. */
        private readonly waitForLimit = false,
    ) {}

    async read(day: IsoDate): Promise<DayStoreDayRead> {
        const { eventDate } = this.fields;
        const bounds = dayBounds(day);
        const { rows, total } = await this.load(
            {
                [`>=${eventDate.filterKey}`]: bounds.bitrixFrom,
                [`<${eventDate.filterKey}`]: bounds.bitrixTo,
            },
            `день ${day}`,
            DAY_STORE_ELEMENTS_CAP,
        );
        return { ...this.collect(rows), total };
    }

    /**
     * Дочитка порциями: сначала новые элементы после последнего id, затем
     * правки с момента (с позиции прошлого запуска); на обе части — не
     * больше 5 порций за запуск. Каждая порция отдаётся обработчику (запись
     * и позиция) сразу после чтения.
     */
    async readUpdates(
        query: DayStoreUpdatesQuery,
        onPortion: DayStorePortionHandler,
    ): Promise<DayStoreUpdatesRead> {
        const result: DayStoreUpdatesRead = {
            total: 0,
            issues: emptyDayStoreIssues(),
            portions: 0,
            complete: true,
            readMs: {
                [DAY_STORE_UPDATES_PART.added]: 0,
                [DAY_STORE_UPDATES_PART.modified]: 0,
            },
        };
        const added: UpdatesPart[] =
            query.afterId === null
                ? []
                : [
                      {
                          part: DAY_STORE_UPDATES_PART.added,
                          filter: {},
                          startAfter: query.afterId,
                      },
                  ];
        const parts: UpdatesPart[] = [
            ...added,
            {
                part: DAY_STORE_UPDATES_PART.modified,
                filter: {
                    [`>=${MODIFIED_AT_FIELD}`]: query.modifiedSinceLocal,
                    // Новые записи (после afterId) уже читает часть «новые»:
                    // правки — только по записям, что были в хранилище к
                    // началу запуска. Запись, созданную между частями, возьмёт
                    // следующий запуск частью «новые».
                    ...(query.afterId === null
                        ? {}
                        : { [`<=${ELEMENT_ID_FIELD}`]: query.afterId }),
                },
                startAfter: query.modifiedStartAfter,
            },
        ];
        for (const part of parts) {
            const done = await this.readPart(part, result, onPortion);
            if (!done) {
                result.complete = false;
                break;
            }
        }
        return result;
    }

    /** Порции одной части; false — кончились порции, часть не дочитана. */
    private async readPart(
        part: UpdatesPart,
        result: DayStoreUpdatesRead,
        onPortion: DayStorePortionHandler,
    ): Promise<boolean> {
        let lastId = part.startAfter;
        for (;;) {
            if (result.portions >= DAY_STORE_TOP_UP_MAX_PORTIONS) return false;
            const startedAt = Date.now();
            const page = await this.load(
                { ...part.filter, [`>${ELEMENT_ID_FIELD}`]: lastId },
                `дочитка после id ${lastId}`,
            );
            result.readMs[part.part] += Date.now() - startedAt;
            result.portions += 1;
            result.total += page.rows.length;
            const { facts, issues } = this.collect(page.rows);
            for (const issue of Object.values(DAY_STORE_ROW_ISSUES)) {
                result.issues[issue] += issues[issue];
            }
            lastId = maxIdOf(page.rows, lastId);
            if (page.rows.length) {
                await onPortion(facts, { part: part.part, lastId });
            }
            if (!page.truncated) return true;
        }
    }

    private load(
        filter: Record<string, unknown>,
        what: string,
        maxTotal?: number,
    ): Promise<PagedResult> {
        return loadListElements(this.api, {
            listId: this.fields.listId,
            filter,
            select: dayStoreSelectFields(this.fields),
            cap: DAY_STORE_ELEMENTS_CAP,
            context: `${DAY_STORE_BATCH_CONTEXT} ${what}`,
            ...(maxTotal !== undefined ? { maxTotal } : {}),
            onFirstPage: bitrixOperatingGuard(
                LISTS_ELEMENT_GET_METHOD,
                this.waitForLimit,
            ),
        });
    }

    /** Разбор записей и счёт бед. */
    private collect(
        rows: readonly ListElementRow[],
    ): Pick<DayStoreDayRead, 'facts' | 'issues'> {
        const issues = emptyDayStoreIssues();
        const facts: KpiEventFactInput[] = [];
        for (const row of rows) {
            const mapped = mapListElementToFact(row, this.fields);
            for (const issue of mapped.issues) issues[issue] += 1;
            if (mapped.fact) facts.push(mapped.fact);
        }
        return { facts, issues };
    }
}
