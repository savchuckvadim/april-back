import {
    droppedSaleSources,
    isMalformedTagCodes,
    parseEventTags,
    pickSaleSources,
    saleSourceTags,
} from '@lib/portal-lib/store/app-settings/lib/event-tags.const';

export interface SaleSourceCheckInput {
    /** Присланное в `sale.sources` — как пришло (вложенный DTO не проверяется). */
    readonly sources: unknown;
    /** Постпродажа: сделки продажи нет — источник не требуется. */
    readonly isPostSale: boolean;
    /** Режим ТМЦ — источник не требуется, как у постпродажи. */
    readonly isTmcMode: boolean;
    /** Настройки «Звонков» портала (`event_tags`, `require_sale_source`). */
    readonly settings: Record<string, unknown>;
}

/** Что не так с источниками в отчёте о продаже. */
export interface SaleSourceCheck {
    /** Обязателен (`require_sale_source`), а не выбран ни один. */
    readonly missing: boolean;
    /** Присланные коды, которых нет среди источников каталога. */
    readonly dropped: readonly string[];
    /** Прислано не списком строк — ничего не записано. */
    readonly malformed: boolean;
}

const NO_ISSUES: SaleSourceCheck = {
    missing: false,
    dropped: [],
    malformed: false,
};

/**
 * Проверка источников в отчёте о ПРОДАЖЕ (решение 21.12.2026): только
 * предупреждение, отчёт сервер не отвергает (как с суммой, решение 15.09).
 * Источников в каталоге нет — проверять нечего. Источников может быть
 * несколько; обязателен — хотя бы один, кроме постпродажи и режима ТМЦ.
 * Что пришло не списком строк, разбирается в пустой список.
 */
export function checkSaleSource(input: SaleSourceCheckInput): SaleSourceCheck {
    const catalog = parseEventTags(input.settings['eventTags']);
    if (!saleSourceTags(catalog).length) return NO_ISSUES;
    const exempt = input.isPostSale || input.isTmcMode;
    return {
        missing:
            !exempt &&
            input.settings['requireSaleSource'] === true &&
            pickSaleSources(catalog, input.sources).length === 0,
        dropped: droppedSaleSources(catalog, input.sources),
        malformed: isMalformedTagCodes(input.sources),
    };
}
