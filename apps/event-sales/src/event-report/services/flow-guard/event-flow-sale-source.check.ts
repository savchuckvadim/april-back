import {
    droppedSaleSources,
    parseEventTags,
    pickSaleSources,
    saleSourceTags,
} from '@lib/portal-lib/store/app-settings/lib/event-tags.const';

export interface SaleSourceCheckInput {
    /** Коды, присланные в `sale.sources`. */
    readonly sources: readonly string[] | undefined;
    /** Постпродажа (ТМЦ): сделки продажи нет — источник не требуется. */
    readonly isPostSale: boolean;
    /** Настройки «Звонков» портала (`event_tags`, `require_sale_source`). */
    readonly settings: Record<string, unknown>;
}

/** Что не так с источниками в отчёте о продаже. */
export interface SaleSourceCheck {
    /** Обязателен (`require_sale_source`), а не выбран ни один. */
    readonly missing: boolean;
    /** Присланные коды, которых нет среди источников каталога. */
    readonly dropped: readonly string[];
}

const NO_ISSUES: SaleSourceCheck = { missing: false, dropped: [] };

/**
 * Проверка источников в отчёте о ПРОДАЖЕ (решение 21.12.2026): только
 * предупреждение, отчёт сервер не отвергает (как с суммой, решение 15.09).
 * Источников в каталоге нет или постпродажа — проверять нечего. Источников
 * может быть несколько; обязателен — хотя бы один.
 */
export function checkSaleSource(input: SaleSourceCheckInput): SaleSourceCheck {
    if (input.isPostSale) return NO_ISSUES;
    const catalog = parseEventTags(input.settings['eventTags']);
    if (!saleSourceTags(catalog).length) return NO_ISSUES;
    return {
        missing:
            input.settings['requireSaleSource'] === true &&
            pickSaleSources(catalog, input.sources).length === 0,
        dropped: droppedSaleSources(catalog, input.sources),
    };
}
