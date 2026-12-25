import { toLinkedIds } from '../../cold-hook-v2/lib/deal-link-fields';
import type { PozvonTailClient } from './pozvon-tails';

/** Id Битрикса из строки, числа или мусора; пусто и мусор — 0. */
export const toBitrixId = (raw: unknown): number => {
    const id = Number(raw);
    return Number.isInteger(id) && id > 0 ? id : 0;
};

/**
 * Чья это сделка или элемент смарта: по компании либо по сделке находит
 * ключ клиента прогона. Значения полей-ссылок приходят и как `CO_77`, и как
 * `77`, и списком — разбирает общий с холодным обзвоном `toLinkedIds`.
 */
export class PozvonTailOwners {
    private readonly byCompany = new Map<number, string>();
    private readonly byDeal = new Map<number, string>();

    constructor(clients: readonly PozvonTailClient[]) {
        for (const client of clients) {
            if (client.companyId) {
                this.byCompany.set(client.companyId, client.key);
            }
            for (const dealId of client.baseDealIds) {
                this.byDeal.set(dealId, client.key);
            }
        }
    }

    /** Найденный спутник тоже ведёт к клиенту: элементы ссылаются и на него. */
    addDeal(dealId: number, key: string): void {
        this.byDeal.set(dealId, key);
    }

    ofCompany(raw: unknown): string | undefined {
        return firstKey(toLinkedIds(raw, /^CO_/i), this.byCompany);
    }

    ofDeal(raw: unknown): string | undefined {
        return firstKey(toLinkedIds(raw, /^D_/i), this.byDeal);
    }
}

const firstKey = (
    ids: readonly number[],
    owners: ReadonlyMap<number, string>,
): string | undefined =>
    ids.map(id => owners.get(id)).find(key => key !== undefined);
