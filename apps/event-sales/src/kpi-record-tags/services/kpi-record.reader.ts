import { ServiceUnavailableException } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { isBitrixNotFound } from '@lib/bitrix';
import type { IPBXList } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { SALES_LIST_CODES } from '@lib/portal-lib/pbx/pbx-sales-list-reader/type/sales-list-record.type';
import { PBX_SALES_KPI_LIST_FIELD_CODES } from '@lib/portal-lib/pbx/pbx-sales-kpi-list/type/pbx-sales-kpi-list-field.type';
import { EnumSalesKpiEventType } from '@lib/portal-lib/pbx/pbx-sales-kpi-list/type/pbx-sales-kpi-list.enum';
import { listFilterKey } from '../../shared/kpi-list-flow/lib/kpi-list-value.util';
import {
    KPI_RECORD_LIST,
    KPI_RECORD_TAGS_TEXT,
    type KpiRecordList,
} from '../kpi-record-tags.const';
import {
    type KpiListElement,
    pairCodeOf,
    readRecordFacts,
    type KpiRecordFacts,
} from '../lib/kpi-record-element';
import { localDayBounds } from '../lib/kpi-record-dates';
import { isDoneRecord, isUniqCopyRecord } from '../lib/kpi-record-tags-merge';

/** Строка списка: сам элемент целиком и разбор. */
export interface KpiRecordRow {
    readonly list: IPBXList;
    readonly listKind: KpiRecordList;
    readonly element: KpiListElement;
    readonly facts: KpiRecordFacts;
}

/**
 * Строка события, которую не удалось прочитать (Битрикс ответил ошибкой):
 * её нельзя считать «нет строки» — она идёт в итог как незаписанная.
 * elementId null — строку искали по коду или выборкой, id не известен.
 */
export interface KpiRecordReadFailure {
    readonly list: KpiRecordList;
    readonly elementId: number | null;
    readonly error: string;
}

/** Запись события: строка KPI, её пара в истории и копии уникальных. */
export interface KpiRecordSet {
    readonly target: KpiRecordRow;
    readonly kpi: KpiRecordRow | null;
    readonly history: KpiRecordRow | null;
    /** Копии уникальных презентаций записи «Презентация состоялась». */
    readonly uniq: readonly KpiRecordRow[];
    /** Связанные строки, которые не прочитались. */
    readonly readFailures: readonly KpiRecordReadFailure[];
}

/** Свежее чтение строки: есть, нет (подтверждено пустым ответом), сбой. */
export type KpiRecordReread =
    | { readonly row: KpiRecordRow; readonly error?: undefined }
    | { readonly row: null; readonly error: string | null };

/**
 * Ответ чтения: элементы (в т. ч. пусто — «строки нет») или сбой; notFound
 * — Битрикс ответил «не найдено» (так он отвечает на ELEMENT_CODE без
 * элемента, см. KpiListElementLookup).
 */
type KpiListRead =
    | { readonly ok: true; readonly items: KpiListElement[] }
    | {
          readonly ok: false;
          readonly error: string;
          readonly notFound: boolean;
      };

/**
 * Чтение записи для «Изменить признаки» — прямыми `lists.element.get` без
 * select (нужны ВСЕ свойства: запись потом переписывается целиком),
 * последовательно, без batch. Пара KPI ↔ история — по коду элемента
 * (`history_X` ↔ `kpi_X`, финал — тот же код); копии уникальных
 * презентаций — строки KPI с той же привязкой и той же датой события.
 *
 * «Строки нет» — подтверждённо пустой ответ (у пары по коду — ещё и ответ
 * Битрикса «не найдено»); прочая ошибка Битрикса — это
 * «не прочитали»: сама запись и её KPI-пара — 503 «повторите», прочие
 * связанные строки — в {@link KpiRecordSet.readFailures}.
 *
 * NOTE: не `@Injectable` — создаётся `new` рядом со своим BitrixService.
 */
export class KpiRecordReader {
    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
    ) {}

    /** Запись по строке выбранного списка; строки нет — null. */
    async resolve(
        listKind: KpiRecordList,
        elementId: number,
    ): Promise<KpiRecordSet | null> {
        const list = this.listOf(listKind);
        if (!list) return null;
        const target = this.required(
            await this.byId(list, listKind, elementId),
        );
        if (!target) return null;
        const readFailures: KpiRecordReadFailure[] = [];
        const kpi =
            listKind === KPI_RECORD_LIST.kpi
                ? target
                : this.required(await this.pairOf(target, KPI_RECORD_LIST.kpi));
        let history: KpiRecordRow | null = target;
        if (listKind !== KPI_RECORD_LIST.history) {
            const pair = await this.pairOf(target, KPI_RECORD_LIST.history);
            history = pair.row;
            if (pair.error) {
                readFailures.push({
                    list: KPI_RECORD_LIST.history,
                    elementId: null,
                    error: pair.error,
                });
            }
        }
        let uniq: KpiRecordRow[] = [];
        if (kpi) {
            const copies = await this.uniqCopies(kpi);
            uniq = copies.rows;
            if (copies.error) {
                readFailures.push({
                    list: KPI_RECORD_LIST.kpi,
                    elementId: null,
                    error: `копии уникальных презентаций: ${copies.error}`,
                });
            }
        }
        return { target, kpi, history, uniq, readFailures };
    }

    /** Свежая копия строки (под замком перед записью). */
    async reread(row: KpiRecordRow): Promise<KpiRecordReread> {
        return this.byId(row.list, row.listKind, row.facts.elementId);
    }

    /** Строка без которой правка невозможна: сбой — 503, пусто — null. */
    private required(read: KpiRecordReread): KpiRecordRow | null {
        if (read.row) return read.row;
        if (read.error) {
            throw new ServiceUnavailableException(
                KPI_RECORD_TAGS_TEXT.readFailed,
            );
        }
        return null;
    }

    private listOf(listKind: KpiRecordList): IPBXList | null {
        return this.portal.getListByCode(SALES_LIST_CODES[listKind]) ?? null;
    }

    private async pairOf(
        row: KpiRecordRow,
        toKind: KpiRecordList,
    ): Promise<KpiRecordReread> {
        const code = pairCodeOf(row.facts.code, toKind);
        const list = this.listOf(toKind);
        if (!code || !list) return { row: null, error: null };
        const read = await this.read(list, { ELEMENT_CODE: code });
        // Пары нет: на ELEMENT_CODE без элемента Битрикс отвечает ошибкой
        // «not found» — это «нет строки», а не сбой (у истории без KPI-пары
        // будет «не нашлась запись KPI», а не 503).
        if (!read.ok && read.notFound) return { row: null, error: null };
        if (!read.ok) return { row: null, error: read.error };
        const element = read.items.find(item => String(item['CODE']) === code);
        return element
            ? { row: this.toRow(list, toKind, element) }
            : { row: null, error: null };
    }

    /**
     * Копии уникальных у записи «Презентация состоялась»: та же первая
     * привязка (копия — клон исходной строки), та же дата события и
     * действие. Выборка — сутки вокруг МЕСТНОГО дня записи, точное
     * совпадение — по ответу.
     */
    private async uniqCopies(
        kpi: KpiRecordRow,
    ): Promise<{ rows: KpiRecordRow[]; error: string | null }> {
        const facts = kpi.facts;
        const none = { rows: [], error: null };
        if (
            facts.eventType !== EnumSalesKpiEventType.presentation ||
            !isDoneRecord(facts)
        ) {
            return none;
        }
        const link = facts.crm[0];
        const bounds = localDayBounds(facts.eventDate);
        const crm = this.portal.getIdByCodeFieldList(
            kpi.list,
            PBX_SALES_KPI_LIST_FIELD_CODES.crm,
        );
        const date = this.portal.getIdByCodeFieldList(
            kpi.list,
            PBX_SALES_KPI_LIST_FIELD_CODES.event_date,
        );
        if (!link || !bounds || !crm || !date) return none;
        const read = await this.read(kpi.list, {
            filter: {
                [`=${listFilterKey(crm)}`]: link,
                [`>${listFilterKey(date)}`]: bounds.after,
                [`<${listFilterKey(date)}`]: bounds.before,
            },
        });
        if (!read.ok) return { rows: [], error: read.error };
        return {
            rows: read.items
                .map(item => this.toRow(kpi.list, KPI_RECORD_LIST.kpi, item))
                .filter(
                    row =>
                        isUniqCopyRecord(row.facts) &&
                        row.facts.eventDate === facts.eventDate &&
                        row.facts.eventAction === facts.eventAction,
                ),
            error: null,
        };
    }

    private async byId(
        list: IPBXList,
        listKind: KpiRecordList,
        elementId: number,
    ): Promise<KpiRecordReread> {
        // Точная адресация фильтром по ID: штатный ключ lists.element.get.
        const read = await this.read(list, { filter: { ID: elementId } });
        if (!read.ok) return { row: null, error: read.error };
        const element = read.items.find(
            item => Number(item['ID']) === elementId,
        );
        return element
            ? { row: this.toRow(list, listKind, element) }
            : { row: null, error: null };
    }

    private toRow(
        list: IPBXList,
        listKind: KpiRecordList,
        element: KpiListElement,
    ): KpiRecordRow {
        return {
            list,
            listKind,
            element,
            facts: readRecordFacts(this.portal, list, element),
        };
    }

    /** Прямое чтение; ошибка Битрикса — сбой, а не пустой ответ. */
    private async read(
        list: IPBXList,
        query: {
            ELEMENT_CODE?: string;
            filter?: Record<string, unknown>;
        },
    ): Promise<KpiListRead> {
        try {
            const response = (await this.bitrix.listItem.get({
                IBLOCK_ID: String(list.bitrixId),
                ...query,
            })) as unknown as { result?: KpiListElement[] } | null;
            return { ok: true, items: response?.result ?? [] };
        } catch (error) {
            return {
                ok: false,
                error: (error as Error).message,
                notFound: isBitrixNotFound(error),
            };
        }
    }
}
