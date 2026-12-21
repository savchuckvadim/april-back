import { PAY_SITE_KEYS } from './april-connect.constants';
import { AprilConnectInvalidItemError } from './april-connect.errors';
import type { PayLinkRequestItem } from './pay.types';

/** Лимиты из openapi/pay.openapi.json (PayLinkBatchItemRequest). */
export const PAY_ITEM_LIMITS = {
    externalIdMax: 128,
    invoiceNumberMax: 64,
    descriptionMax: 255,
    dealIdMax: 64,
    amountMax: 10_000_000,
    emailMax: 254,
} as const;

/**
 * local-part без точки в начале и конце и без «..», домен без запятых и
 * пробелов, метки без дефиса в начале и конце.
 */
export const EMAIL_RE =
    /^[^\s@,.]+(\.[^\s@,.]+)*@[a-zA-Z0-9\u0400-\u04FF]([a-zA-Z0-9\u0400-\u04FF-]*[a-zA-Z0-9\u0400-\u04FF])?(\.[a-zA-Z0-9\u0400-\u04FF]([a-zA-Z0-9\u0400-\u04FF-]*[a-zA-Z0-9\u0400-\u04FF])?)+$/;

/**
 * Проверка счетов до сетевого вызова: лимиты схемы сервера и дубли
 * external_id во всём списке. Пробелы по краям e-mail обрезаются (адрес часто
 * копируют из Битрикса с пробелами); возвращаются счета в том виде, в котором
 * они уходят на сервер.
 * @throws AprilConnectInvalidItemError с номером счёта и полем
 */
export function prepareItems(
    source: readonly PayLinkRequestItem[],
): PayLinkRequestItem[] {
    const seen = new Set<string>();
    return source.map((original, index) => {
        const item: PayLinkRequestItem =
            typeof original.customer_email === 'string'
                ? {
                      ...original,
                      customer_email: original.customer_email.trim(),
                  }
                : original;
        assertItem(item, index);
        if (seen.has(item.external_id)) {
            throw new AprilConnectInvalidItemError(
                index,
                'external_id',
                'повторяется в списке: у каждого счёта должен быть свой',
                item.external_id,
            );
        }
        seen.add(item.external_id);
        return item;
    });
}

function assertItem(item: PayLinkRequestItem, index: number): void {
    const externalId: unknown = item.external_id;
    const fail = (field: string, reason: string): never => {
        throw new AprilConnectInvalidItemError(
            index,
            field,
            reason,
            typeof externalId === 'string' ? externalId : undefined,
        );
    };
    const text = (field: string, value: unknown, max: number): void => {
        if (typeof value !== 'string' || value.trim() === '') {
            fail(field, 'нужна непустая строка');
        } else if (value.length > max) {
            fail(field, `длина больше ${max} знаков`);
        }
    };

    text('external_id', item.external_id, PAY_ITEM_LIMITS.externalIdMax);
    text(
        'invoice_number',
        item.invoice_number,
        PAY_ITEM_LIMITS.invoiceNumberMax,
    );
    text('description', item.description, PAY_ITEM_LIMITS.descriptionMax);
    const amount: unknown = item.amount;
    if (
        typeof amount !== 'number' ||
        !Number.isFinite(amount) ||
        amount <= 0 ||
        amount > PAY_ITEM_LIMITS.amountMax
    ) {
        fail(
            'amount',
            `сумма должна быть больше 0 и не больше ${PAY_ITEM_LIMITS.amountMax}`,
        );
    }
    const siteKeys: readonly unknown[] = PAY_SITE_KEYS;
    if (!siteKeys.includes(item.site_key)) {
        fail('site_key', `допустимо: ${PAY_SITE_KEYS.join(', ')}`);
    }
    const email: unknown = item.customer_email;
    if (
        typeof email !== 'string' ||
        email.length > PAY_ITEM_LIMITS.emailMax ||
        !EMAIL_RE.test(email)
    ) {
        fail('customer_email', 'неверный формат e-mail');
    }
    const dealId: unknown = item.deal_id;
    if (
        dealId !== undefined &&
        dealId !== null &&
        (typeof dealId !== 'string' ||
            dealId.length > PAY_ITEM_LIMITS.dealIdMax)
    ) {
        fail(
            'deal_id',
            `нужна строка не длиннее ${PAY_ITEM_LIMITS.dealIdMax} знаков`,
        );
    }
}
