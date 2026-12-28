import { isReportViewColumnCode } from '@lib/portal-lib/store/app-settings';
import { PORTAL_VIEW_LIMITS } from './portal-view.const';
import { joinCsvList, parseCsvList, uniqueList } from './portal-view-csv.util';
import { isoOrNull } from './portal-view-text.util';
import type {
    PortalViewChanges,
    PortalViewSettingValues,
    PortalViewSettingsPatch,
    PortalViewState,
} from './portal-view.types';

/**
 * Колонки таблицы событий по умолчанию для портала (28.12.2026): какие
 * показатели видит сотрудник, который не выбирал колонки сам, и отметка
 * «применить всем» — личный выбор, сделанный раньше неё, не действует.
 * Сам выбор сотрудника из базы не стирается (см. report-settings).
 */

type ColumnsViewState = Pick<
    PortalViewState,
    'defaultColumns' | 'columnsForAllAt'
>;

type ColumnsViewChanges = Pick<
    PortalViewChanges,
    'defaultColumns' | 'applyColumnsToAll'
>;

/** Список кодов колонок: известный формат, без повторов, порядок сохраняется. */
export function normalizeDefaultColumns(codes: readonly string[]): string[] {
    return uniqueList(codes)
        .filter(isReportViewColumnCode)
        .slice(0, PORTAL_VIEW_LIMITS.columns);
}

/** Сохранённые ключи → колонки портала; пусто — видны все колонки. */
export function columnsViewFromSettings(
    values: Pick<
        PortalViewSettingValues,
        'reportViewColumns' | 'reportViewColumnsForAllAt'
    >,
): ColumnsViewState {
    return {
        defaultColumns: normalizeDefaultColumns(
            parseCsvList(values.reportViewColumns),
        ),
        columnsForAllAt: isoOrNull(values.reportViewColumnsForAllAt),
    };
}

/** Колонки из запроса: только переданное; `false` и null — «не менять». */
export function columnsViewChanges(request: {
    defaultColumns?: readonly string[] | null;
    applyColumnsToAll?: boolean | null;
}): ColumnsViewChanges {
    const { defaultColumns, applyColumnsToAll } = request;
    return {
        ...(defaultColumns === undefined || defaultColumns === null
            ? {}
            : { defaultColumns: normalizeDefaultColumns(defaultColumns) }),
        ...(applyColumnsToAll === true ? { applyColumnsToAll } : {}),
    };
}

/** Меняет ли запрос колонки портала (право — только суперпользователь). */
export function touchesColumnsView(changes: ColumnsViewChanges): boolean {
    return (
        changes.defaultColumns !== undefined ||
        changes.applyColumnsToAll !== undefined
    );
}

/** Изменения → патч ключей; «применить всем» запоминает момент сохранения. */
export function columnsViewSettingsPatch(
    changes: ColumnsViewChanges,
    savedAt: string,
): Pick<
    PortalViewSettingsPatch,
    'reportViewColumns' | 'reportViewColumnsForAllAt'
> {
    return {
        ...(changes.defaultColumns === undefined
            ? {}
            : { reportViewColumns: joinCsvList(changes.defaultColumns) }),
        ...(changes.applyColumnsToAll === undefined
            ? {}
            : { reportViewColumnsForAllAt: savedAt }),
    };
}
