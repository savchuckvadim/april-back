import { BitrixOwnerTypeId } from '@lib/bitrix';
import type { IBXActivityBinding } from '@lib/bitrix/domain/activity/interfaces/bx-activity.interface';

/**
 * Чистые куски поиска сделки для звонка не из сделки и не из лида: какая
 * компания и какой контакт у дела и какая из найденных сделок подходит.
 */

/** Сделка из списка: id, момент последнего изменения и ответственный. */
export interface ClientCardDealCandidate {
    ID?: number | string;
    DATE_MODIFY?: string | number | boolean | string[] | number[];
    ASSIGNED_BY_ID?: string | number | boolean | string[] | number[];
}

const positiveId = (value: unknown): number | null => {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
};

/** Первый элемент связей дела заданного типа (компания, контакт). */
function boundId(
    bindings: readonly IBXActivityBinding[],
    typeId: BitrixOwnerTypeId,
): number | null {
    for (const binding of bindings) {
        if (Number(binding.entityTypeId) !== Number(typeId)) continue;
        const id = positiveId(binding.entityId);
        if (id !== null) return id;
    }
    return null;
}

/**
 * Компания дела звонка из его связей: у звонка из карточки контакта в
 * связях есть и контакт, и компания. Нет компании — null (дальше ищем
 * компанию самого контакта).
 */
export const companyIdFromBindings = (
    bindings: readonly IBXActivityBinding[],
): number | null => boundId(bindings, BitrixOwnerTypeId.COMPANY);

/** Контакт дела звонка из его связей (дело смарт-процесса, привязанное к контакту). */
export const contactIdFromBindings = (
    bindings: readonly IBXActivityBinding[],
): number | null => boundId(bindings, BitrixOwnerTypeId.CONTACT);

/**
 * Самая свежая сделка по дате изменения; при равенстве или нечитаемой дате —
 * с большим номером. Порядок ответа Битрикса не используется. Пусто — null.
 */
export function latestDealId(
    deals: readonly ClientCardDealCandidate[],
): number | null {
    let bestId: number | null = null;
    let bestMs = Number.NEGATIVE_INFINITY;
    for (const deal of deals) {
        const id = positiveId(deal.ID);
        if (id === null) continue;
        const parsed = Date.parse(String(deal.DATE_MODIFY ?? ''));
        const ms = Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
        if (
            ms > bestMs ||
            (ms === bestMs && (bestId === null || id > bestId))
        ) {
            bestId = id;
            bestMs = ms;
        }
    }
    return bestId;
}

/**
 * Сделка для контекста звонка: самая свежая открытая сделка ЗВОНИВШЕГО;
 * у него нет — самая свежая открытая сделка клиента у любого ответственного;
 * сделок нет вовсе — null.
 */
export function dealIdForCaller(
    deals: readonly ClientCardDealCandidate[],
    callerUserId: number,
): number | null {
    const own = deals.filter(
        deal => Number(deal.ASSIGNED_BY_ID) === callerUserId,
    );
    return latestDealId(own) ?? latestDealId(deals);
}

/** Компания контакта: основная, иначе первая в списке; пусто — null. */
export function primaryCompanyId(
    items: readonly {
        COMPANY_ID: number | string;
        IS_PRIMARY?: 'Y' | 'N';
    }[],
): number | null {
    const primary = items.find(item => item.IS_PRIMARY === 'Y');
    for (const item of primary ? [primary] : items) {
        const id = positiveId(item.COMPANY_ID);
        if (id !== null) return id;
    }
    return null;
}
