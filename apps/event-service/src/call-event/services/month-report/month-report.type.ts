import { IBXDeal, IBXItem } from '@/modules/bitrix';
import { PbxServiceMonthFieldCode } from '@lib/portal-lib/pbx';
import { OrkHistoryRow } from '../../../ork-history';
import { BatchFieldValue } from '../../../shared/batch/batch-fields';

/** Контакт компании для карточки месяца. */
export interface ClientContact {
    id: number;
    name: string;
    assignedById: number;
    position: string;
    type: string;
    /** Все телефоны через запятую. */
    phones: string;
    /** Все адреса почты через запятую. */
    emails: string;
    /** Сколько коммуникаций в месяц нужно этому контакту. */
    callsPerMonth: number;
    /** Насколько удовлетворены потребности, %. */
    needDegree: number;
}

/** Всё, из чего собираются карточки «Отчёт за месяц» одной компании. */
export interface MonthReportSource {
    contacts: ClientContact[];
    /** Сервисная сделка: своя у события, иначе последняя у компании. */
    deal: IBXDeal | null;
    productNames: string[];
    /** Строки «ОРК История» компании. */
    history: OrkHistoryRow[];
    /** Карточки этой компании, созданные в текущем месяце. */
    cards: IBXItem[];
}

/** Значения карточки месяца по кодам полей. */
export type MonthCardValues = Partial<
    Record<PbxServiceMonthFieldCode, BatchFieldValue>
>;

/** Карточка месяца: одна на компанию и по одной на каждый контакт. */
export interface MonthCard {
    /** `null` — карточка самой компании. */
    contactId: number | null;
    title: string;
    assignedById: number;
    values: MonthCardValues;
}
