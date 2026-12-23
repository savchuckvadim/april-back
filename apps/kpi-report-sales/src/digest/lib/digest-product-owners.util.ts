/**
 * Чьи товарные строки показываются у презентаций и продаж дня (чистые
 * функции): свои — у презентации со своим комплектом или суммой и суммой
 * больше нуля; иначе — строки основной сделки, если комплект или сумма
 * взяты с неё; у продажи с суммой — свои.
 *
 * Решение зависит от основной сделки (её комплект и сумма), а строки сделок
 * из списков дня читаются той же пачкой, что и она (одна пачка вместо
 * двух). Поэтому до пачки берутся все возможные владельцы
 * (`productRowCandidatesOf`), после неё — настоящие (`productRowOwnersOf`),
 * как раньше.
 */
import type {
    KpiDigestPresentationDto,
    KpiDigestSaleDto,
} from '../dto/digest-presentations.dto';
import { dealText } from './digest-deal-fields.util';

/**
 * Владелец строк каждой презентации и продажи (после основных сделок).
 * Ключ — id презентации, у продаж — минус id.
 */
export function productRowOwnersOf(
    items: readonly KpiDigestPresentationDto[],
    sales: readonly KpiDigestSaleDto[],
): Map<number, number> {
    const ownerOf = new Map<number, number>();
    for (const item of items) {
        const owner =
            item.complectSource === 'presentation' && item.sum > 0
                ? item.dealId
                : item.complectSource === 'base'
                  ? (item.baseDeal?.id ?? null)
                  : null;
        if (owner) ownerOf.set(item.dealId, owner);
    }
    for (const sale of sales) {
        if (sale.opportunity > 0) ownerOf.set(-sale.dealId, sale.dealId);
    }
    return ownerOf;
}

/** Возможные владельцы строк: из списков дня и прочие основные сделки. */
export interface ProductRowCandidates {
    /**
     * Сделки из списков дня (свои, продажи; основная — если она продажа
     * дня): они есть, их строки можно читать до решения — общей пачкой.
     */
    listed: number[];
    /**
     * Прочие основные сделки: есть ли они, видно только из пачки. Удалённую
     * или слитую `crm.deal.list` по ID молча пропускает (владельцем она не
     * станет), а `crm.item.productrow.list` отвечает на неё ACCESS_DENIED —
     * strict-пачка упала бы целиком. Их строки — после пачки и только у
     * настоящих владельцев, как раньше.
     */
    unlisted: number[];
}

/**
 * Все возможные владельцы строк, пока основные сделки не прочитаны (по
 * порядку презентаций и продаж, без дублей). Настоящие владельцы
 * (`productRowOwnersOf` после основных сделок) — всегда среди них:
 *  - своя сделка — если комплект или сумма свои и сумма больше нуля либо
 *    есть основная сделка (её сумма станет суммой презентации);
 *  - основная сделка — если своего комплекта нет (комплект или сумма могут
 *    прийти с неё);
 *  - продажа с суммой — своя.
 */
export function productRowCandidatesOf(
    items: readonly KpiDigestPresentationDto[],
    sales: readonly KpiDigestSaleDto[],
): ProductRowCandidates {
    const candidates = new Set<number>();
    for (const item of items) {
        const baseId = item.baseDeal?.id ?? null;
        if (
            item.complectSource === 'presentation' &&
            (item.sum > 0 || baseId)
        ) {
            candidates.add(item.dealId);
        }
        if (baseId && !item.complectName) candidates.add(baseId);
    }
    for (const sale of sales) {
        if (sale.opportunity > 0) candidates.add(sale.dealId);
    }
    const listed = new Set([
        ...items.map(item => item.dealId),
        ...sales.map(sale => sale.dealId),
    ]);
    const all = [...candidates];
    return {
        listed: all.filter(id => listed.has(id)),
        unlisted: all.filter(id => !listed.has(id)),
    };
}

/** Названия товаров ответа `crm.item.productrow.list`: без пустых и дублей. */
export function productNamesOf(payload: unknown): string[] {
    const rows =
        (payload as { productRows?: { productName?: unknown }[] } | undefined)
            ?.productRows ?? [];
    return [
        ...new Set(
            rows.map(row => dealText(row.productName).trim()).filter(Boolean),
        ),
    ];
}

/**
 * Названия товаров у презентаций (строки владельца) и продаж (свои); нет
 * своего комплекта — первый товар. Названий нет — пустой список.
 */
export function applyProductNames(
    items: KpiDigestPresentationDto[],
    sales: KpiDigestSaleDto[],
    ownerOf: ReadonlyMap<number, number>,
    names: ReadonlyMap<number, string[]>,
): void {
    const namesOf = (dealId: number): string[] => names.get(dealId) ?? [];
    for (const item of items) {
        const owner = ownerOf.get(item.dealId);
        if (!owner) continue;
        item.productNames = namesOf(owner);
        if (!item.complectName && item.productNames.length) {
            item.complectName = item.productNames[0];
        }
    }
    for (const sale of sales) {
        sale.productNames = namesOf(sale.dealId);
        if (!sale.complectName && sale.productNames.length) {
            sale.complectName = sale.productNames[0];
        }
    }
}
