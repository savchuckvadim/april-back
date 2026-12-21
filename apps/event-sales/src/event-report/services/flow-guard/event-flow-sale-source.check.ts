import {
    parseEventTags,
    pickSaleSource,
    saleSourceTags,
} from '@lib/portal-lib/store/app-settings/lib/event-tags.const';

/** Что не так с источником продажи в отчёте о продаже. */
export const SALE_SOURCE_ISSUE = {
    /** Обязателен (`require_sale_source`), а не выбран ни один. */
    missing: 'missing',
    /** Выбрано несколько — пишется первый по порядку каталога. */
    multiple: 'multiple',
} as const;

export type SaleSourceIssue =
    (typeof SALE_SOURCE_ISSUE)[keyof typeof SALE_SOURCE_ISSUE];

export interface SaleSourceCheckInput {
    /** Коды, отмеченные в отчёте (`report.tags`). */
    readonly tags: readonly string[] | undefined;
    /** Постпродажа (ТМЦ): сделки продажи нет — источник не требуется. */
    readonly isPostSale: boolean;
    /** Настройки «Звонков» портала (`event_tags`, `require_sale_source`). */
    readonly settings: Record<string, unknown>;
}

/**
 * Проверка источника в отчёте о ПРОДАЖЕ (решение 21.12.2026): только
 * предупреждение, отчёт сервер не отвергает (как с суммой, решение 15.09).
 * Нет источников в каталоге или постпродажа — проверять нечего; несколько
 * выбранных — `multiple` (пишется первый); обязателен и не выбран —
 * `missing`.
 */
export function checkSaleSource(
    input: SaleSourceCheckInput,
): SaleSourceIssue | null {
    if (input.isPostSale) return null;
    const catalog = parseEventTags(input.settings['eventTags']);
    if (!saleSourceTags(catalog).length) return null;
    const pick = pickSaleSource(input.tags, catalog);
    if (pick.dropped.length) return SALE_SOURCE_ISSUE.multiple;
    if (!pick.code && input.settings['requireSaleSource'] === true) {
        return SALE_SOURCE_ISSUE.missing;
    }
    return null;
}
