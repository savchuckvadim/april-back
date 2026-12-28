import type { SavedReportFilterDto } from '../dto/report-filter.dto';

/** Колонки портала по умолчанию и момент «применить всем». */
export interface PortalColumns {
    /** Коды колонок; пусто — видны все. */
    codes: readonly string[];
    /** Когда набор применили всем (ISO); null — не применяли. */
    forAllAt: string | null;
}

/** Набор портала не задан: все колонки, личный выбор в силе. */
export const NO_PORTAL_COLUMNS: PortalColumns = { codes: [], forAllAt: null };

const timeOf = (iso: string | null | undefined): number | null => {
    const time = iso ? Date.parse(iso) : Number.NaN;
    return Number.isNaN(time) ? null : time;
};

/**
 * Берёт ли сохранённый фильтр колонки у портала. Да — если сотрудник их не
 * выбирал (отметка при сохранении) или выбрал раньше, чем набор портала
 * применили всем. Фильтр без даты сохранения записан до появления отметки,
 * то есть заведомо раньше.
 */
export const followsPortalColumns = (
    filter: SavedReportFilterDto,
    portal: PortalColumns,
): boolean => {
    if (filter.followsPortalColumns === true) return true;
    const forAllAt = timeOf(portal.forAllAt);
    if (forAllAt === null) return false;
    const savedAt = timeOf(filter.savedAt);
    return savedAt === null || savedAt < forAllAt;
};

/**
 * Сохранённый фильтр с действующими колонками: период и сотрудники всегда
 * личные, колонки — личные или портала.
 */
export const withPortalColumns = (
    filter: SavedReportFilterDto,
    portal: PortalColumns,
): SavedReportFilterDto =>
    followsPortalColumns(filter, portal)
        ? { ...filter, actions: [...portal.codes], followsPortalColumns: true }
        : filter;
