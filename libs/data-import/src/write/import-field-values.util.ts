import { PBX_CONCURENT_BRAND_CODES } from '@lib/portal-lib/pbx-domain/field/type/sales/event/concurents/pbx-concurents-dictionary.const';
import { CompetitorMatch } from '../competitor/competitor-match.util';
import { ImportCurrency } from '../normalize/money.util';
import { uniqueStrings } from '../shared/text.util';
import { ImportFieldTarget } from './import-field-target.const';
import { ImportWriteFieldMap } from './import-write.types';

/**
 * Значения UF-полей — общее для компании и контакта: поля у них одни и те
 * же по смыслу, отличаются только цели карты и ID вариантов списка.
 */

/** Разделитель нескольких значений в одной строке (комплекты, тексты). */
const JOIN = '; ';

/**
 * Набор значений по карте. Поле, которого нет в карте (не установлено, не
 * сопоставлено), и пустое значение не пишутся — о пропавших полях сказано
 * в preflight один раз на загрузку, а не на каждую запись.
 */
export function createFieldValues(map: ImportWriteFieldMap) {
    const values: Record<string, unknown> = {};
    const put = (target: ImportFieldTarget, value: unknown): void => {
        const field = map.fields[target];
        if (!field || value === null || value === undefined || value === '')
            return;
        if (Array.isArray(value) && !value.length) return;
        values[field.fieldName] = value;
    };
    return { values, put };
}

/** Значение поля «деньги»: «число|валюта». */
export const moneyFieldValue = (
    amount: number,
    currency: ImportCurrency = 'RUB',
): string => `${amount}|${currency}`;

/** Исходный текст конкурентов одной строкой. */
export const competitorRawValue = (
    competitors: readonly CompetitorMatch[],
): string => uniqueStrings(competitors.map(c => c.raw)).join(JOIN);

/** Комплекты конкурентов одной строкой. */
export const competitorKitValue = (
    competitors: readonly CompetitorMatch[],
): string =>
    uniqueStrings(competitors.flatMap(c => (c.kit ? [c.kit] : []))).join(JOIN);

/**
 * Бренды → ID вариантов списка «Конкуренты»; нет варианта бренда —
 * «Другое»; нет и его — в `unmatched` (исходный текст), в список не пишем.
 */
export function competitorItemIdsOf(
    competitors: readonly CompetitorMatch[],
    itemIds: ImportWriteFieldMap['competitorItemIds'],
): { ids: number[]; unmatched: string[] } {
    const other = itemIds[PBX_CONCURENT_BRAND_CODES.other];
    const ids: number[] = [];
    const unmatched: string[] = [];
    for (const match of competitors) {
        const id = itemIds[match.brand] ?? other;
        if (!id) unmatched.push(match.raw);
        else if (!ids.includes(id)) ids.push(id);
    }
    return { ids, unmatched };
}
