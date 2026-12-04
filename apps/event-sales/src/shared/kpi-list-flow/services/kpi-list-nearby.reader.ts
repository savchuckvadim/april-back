import { BitrixService } from '@/modules/bitrix';
import { IBXListItem } from '@/modules/bitrix/domain/list-item/interface/bx-list-item.interface';
import {
    IField,
    IPBXList,
} from '@lib/portal-lib/portal/interfaces/portal.interface';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PBXDateTime } from '@lib/portal-lib/pbx-domain/date/pbx-datetime';
import { collectSalesKpiLists } from '../lib/kpi-sales-lists';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Строка списка рядом по времени. */
export interface KpiListNearbyRow {
    listType: string;
    elementId: number;
    name: string;
    /** Дата события строки, как её хранит список. */
    eventDate: string | null;
    code: string | null;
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

/** Ключ фильтра свойства — bitrixCamelId (канон SalesListReaderService). */
const filterKey = (field: IField): string =>
    field.bitrixCamelId || field.bitrixId;

/**
 * Строки «ОП KPI» и «ОП История» по одной привязке (`CO_187019`) рядом с
 * моментом события — возможно, их уже записал сам отчёт: запись упала
 * «частично», и обычные строки пишутся со случайным кодом, по коду их не
 * найти.
 *
 * Фильтр — точное совпадение привязки (`=`, без перебора списка — лимит
 * метода на больших порталах, см. SalesListReaderService) и сутки вокруг
 * события по дате; окно в минутах — уже по ответу, в таймзоне портала.
 * Сбой чтения — исключение: «ничего рядом нет» и «не смогли прочитать»
 * для человека, решающего дослать строки, — разные ответы.
 *
 * NOTE: не `@Injectable` — создаётся `new` рядом со своим BitrixService.
 */
export class KpiListNearbyReader {
    private readonly dateTime: PBXDateTime;

    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
    ) {
        this.dateTime = new PBXDateTime(portal);
    }

    async find(
        link: string,
        at: Date,
        windowMs: number,
    ): Promise<KpiListNearbyRow[]> {
        const rows: KpiListNearbyRow[] = [];
        for (const list of collectSalesKpiLists(this.portal)) {
            const crm = this.portal.getIdByCodeFieldList(list, 'crm');
            const date = this.portal.getIdByCodeFieldList(list, 'event_date');
            if (!crm || !date) continue;
            const items = await this.read(list, crm, date, link, at);
            for (const item of items) {
                const row = this.toRow(list, date, item, at, windowMs);
                if (row) rows.push(row);
            }
        }
        return rows;
    }

    private async read(
        list: IPBXList,
        crm: IField,
        date: IField,
        link: string,
        at: Date,
    ): Promise<IBXListItem[]> {
        const day = (ms: number): string =>
            new Date(ms).toISOString().slice(0, 10);
        const response = (await this.bitrix.listItem.get({
            IBLOCK_ID: String(list.bitrixId),
            filter: {
                [`=${filterKey(crm)}`]: link,
                [`>${filterKey(date)}`]: day(at.getTime() - DAY_MS),
                [`<${filterKey(date)}`]: day(at.getTime() + DAY_MS),
            },
        })) as { result?: IBXListItem[] };
        return response?.result ?? [];
    }

    private toRow(
        list: IPBXList,
        date: IField,
        item: IBXListItem,
        at: Date,
        windowMs: number,
    ): KpiListNearbyRow | null {
        const raw = (item as unknown as Record<string, unknown>)[date.bitrixId];
        const eventDate =
            firstScalar(raw) ??
            firstScalar(
                (item as unknown as Record<string, unknown>)[
                    date.bitrixCamelId
                ],
            );
        const when = this.dateTime.fromField(eventDate);
        if (!when) return null;
        if (Math.abs(when.toDayjs().valueOf() - at.getTime()) > windowMs) {
            return null;
        }
        const elementId = Number(item.ID);
        if (!Number.isFinite(elementId) || elementId <= 0) return null;
        return {
            listType: String(list.type),
            elementId,
            name: item.NAME ?? '',
            eventDate,
            code: item.CODE ?? null,
        };
    }
}
