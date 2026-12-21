import { Logger } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import type { IPBXList } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PBXDateTime } from '@lib/portal-lib/pbx-domain/date/pbx-datetime';
import { SALES_LIST_CODES } from '@lib/portal-lib/pbx/pbx-sales-list-reader/type/sales-list-record.type';
import { PBX_SALES_KPI_LIST_FIELD_CODES } from '@lib/portal-lib/pbx/pbx-sales-kpi-list/type/pbx-sales-kpi-list-field.type';
import { EnumSalesKpiEventType } from '@lib/portal-lib/pbx/pbx-sales-kpi-list/type/pbx-sales-kpi-list.enum';
import { listFilterKey } from '../../shared/kpi-list-flow/lib/kpi-list-value.util';
import { KPI_RECORD_LIST, type KpiRecordList } from '../kpi-record-tags.const';
import {
    type KpiListElement,
    pairCodeOf,
    readRecordFacts,
    type KpiRecordFacts,
} from '../lib/kpi-record-element';
import { isDoneRecord, isUniqCopyRecord } from '../lib/kpi-record-tags-merge';

/** Строка списка: сам элемент целиком и разбор. */
export interface KpiRecordRow {
    readonly list: IPBXList;
    readonly listKind: KpiRecordList;
    readonly element: KpiListElement;
    readonly facts: KpiRecordFacts;
}

/** Запись события: строка KPI, её пара в истории и копии уникальных. */
export interface KpiRecordSet {
    readonly target: KpiRecordRow;
    readonly kpi: KpiRecordRow | null;
    readonly history: KpiRecordRow | null;
    /** Копии уникальных презентаций записи «Презентация состоялась». */
    readonly uniq: readonly KpiRecordRow[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Чтение записи для «Изменить признаки» — прямыми `lists.element.get` без
 * select (нужны ВСЕ свойства: запись потом переписывается целиком),
 * последовательно, без batch. Пара KPI ↔ история — по коду элемента
 * (`history_X` ↔ `kpi_X`, финал — тот же код); копии уникальных
 * презентаций — строки KPI с той же привязкой и той же датой события.
 *
 * NOTE: не `@Injectable` — создаётся `new` рядом со своим BitrixService.
 */
export class KpiRecordReader {
    private readonly logger = new Logger(KpiRecordReader.name);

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
        const target = list ? await this.byId(list, listKind, elementId) : null;
        if (!target) return null;
        const kpi =
            listKind === KPI_RECORD_LIST.kpi
                ? target
                : await this.pairOf(target, KPI_RECORD_LIST.kpi);
        const history =
            listKind === KPI_RECORD_LIST.history
                ? target
                : await this.pairOf(target, KPI_RECORD_LIST.history);
        const uniq = kpi ? await this.uniqCopies(kpi) : [];
        return { target, kpi, history, uniq };
    }

    /** Свежая копия строки (под замком перед записью); пропала — null. */
    async reread(row: KpiRecordRow): Promise<KpiRecordRow | null> {
        return this.byId(row.list, row.listKind, row.facts.elementId);
    }

    private listOf(listKind: KpiRecordList): IPBXList | null {
        return this.portal.getListByCode(SALES_LIST_CODES[listKind]) ?? null;
    }

    private async pairOf(
        row: KpiRecordRow,
        toKind: KpiRecordList,
    ): Promise<KpiRecordRow | null> {
        const code = pairCodeOf(row.facts.code, toKind);
        const list = this.listOf(toKind);
        if (!code || !list) return null;
        const items = await this.read(list, { ELEMENT_CODE: code });
        const element = items.find(item => String(item['CODE']) === code);
        return element ? this.toRow(list, toKind, element) : null;
    }

    /**
     * Копии уникальных у записи «Презентация состоялась»: та же первая
     * привязка (копия — клон исходной строки), та же дата события и
     * действие. Выборка — сутки вокруг даты, точное совпадение — по ответу.
     */
    private async uniqCopies(kpi: KpiRecordRow): Promise<KpiRecordRow[]> {
        const facts = kpi.facts;
        if (
            facts.eventType !== EnumSalesKpiEventType.presentation ||
            !isDoneRecord(facts)
        ) {
            return [];
        }
        const link = facts.crm[0];
        const when = new PBXDateTime(this.portal).fromField(facts.eventDate);
        const crm = this.portal.getIdByCodeFieldList(
            kpi.list,
            PBX_SALES_KPI_LIST_FIELD_CODES.crm,
        );
        const date = this.portal.getIdByCodeFieldList(
            kpi.list,
            PBX_SALES_KPI_LIST_FIELD_CODES.event_date,
        );
        if (!link || !when || !crm || !date) return [];
        const at = when.toDayjs().valueOf();
        const day = (ms: number): string =>
            new Date(ms).toISOString().slice(0, 10);
        const items = await this.read(kpi.list, {
            filter: {
                [`=${listFilterKey(crm)}`]: link,
                [`>${listFilterKey(date)}`]: day(at - DAY_MS),
                [`<${listFilterKey(date)}`]: day(at + DAY_MS),
            },
        });
        return items
            .map(item => this.toRow(kpi.list, KPI_RECORD_LIST.kpi, item))
            .filter(
                row =>
                    isUniqCopyRecord(row.facts) &&
                    row.facts.eventDate === facts.eventDate &&
                    row.facts.eventAction === facts.eventAction,
            );
    }

    private async byId(
        list: IPBXList,
        listKind: KpiRecordList,
        elementId: number,
    ): Promise<KpiRecordRow | null> {
        // Точная адресация фильтром по ID: штатный ключ lists.element.get.
        const items = await this.read(list, { filter: { ID: elementId } });
        const element = items.find(item => Number(item['ID']) === elementId);
        return element ? this.toRow(list, listKind, element) : null;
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

    /**
     * Прямое чтение; «элемента нет» Битрикс тоже отдаёт ошибкой — пусто с
     * записью в журнал (как KpiListElementLookup).
     */
    private async read(
        list: IPBXList,
        query: {
            ELEMENT_CODE?: string;
            filter?: Record<string, unknown>;
        },
    ): Promise<KpiListElement[]> {
        try {
            const response = (await this.bitrix.listItem.get({
                IBLOCK_ID: String(list.bitrixId),
                ...query,
            })) as unknown as { result?: KpiListElement[] } | null;
            return response?.result ?? [];
        } catch (error) {
            this.logger.warn(
                `строки списка ${list.bitrixId} не прочитаны: ${(error as Error).message}`,
            );
            return [];
        }
    }
}
