import { resolveReportViewTableHeader } from '@lib/portal-lib/store/app-settings';
import type { RequesterAccess } from '../ai-analytics/domain/access/requester-access.service';
import type {
    PortalViewChanges,
    PortalViewSettingValues,
    PortalViewSettingsPatch,
    PortalViewState,
} from './portal-view.types';

/**
 * Вид таблиц отчёта по умолчанию для портала (решение владельца 15.12.2026):
 * группы колонок в шапке и вид шапки — для сотрудников, которые не меняли
 * свою «Мою таблицу». Разбор из настроек, изменения запроса, патч ключей и
 * право на правку (только суперпользователь). Отдельно от portal-view.util,
 * чтобы тот не рос.
 */

type TableViewState = Pick<
    PortalViewState,
    'tableGroups' | 'tableHeaderMode' | 'quickPeriods'
>;

type TableViewChanges = Pick<
    PortalViewChanges,
    'tableGroups' | 'tableHeaderMode' | 'quickPeriods'
>;

/** Сохранённые ключи → вид таблиц; незаданное и чужой тип — как до 15.12. */
export function tableViewFromSettings(
    values: Pick<
        PortalViewSettingValues,
        | 'reportViewTableGroups'
        | 'reportViewTableHeader'
        | 'reportViewQuickPeriods'
    >,
): TableViewState {
    return {
        tableGroups: values.reportViewTableGroups === true,
        tableHeaderMode: resolveReportViewTableHeader(
            values.reportViewTableHeader,
        ),
        quickPeriods: values.reportViewQuickPeriods === true,
    };
}

/** Вид таблиц из запроса: только переданные поля (null — «не менять»). */
export function tableViewChanges(request: {
    [K in keyof TableViewChanges]?: TableViewChanges[K] | null;
}): TableViewChanges {
    const { tableGroups, tableHeaderMode, quickPeriods } = request;
    return {
        ...(typeof tableGroups === 'boolean' ? { tableGroups } : {}),
        ...(tableHeaderMode === undefined || tableHeaderMode === null
            ? {}
            : { tableHeaderMode }),
        ...(typeof quickPeriods === 'boolean' ? { quickPeriods } : {}),
    };
}

/** Меняет ли запрос вид таблиц портала (право — только суперпользователь). */
export function touchesTableView(changes: TableViewChanges): boolean {
    return (
        changes.tableGroups !== undefined ||
        changes.tableHeaderMode !== undefined ||
        changes.quickPeriods !== undefined
    );
}

/** Изменения → патч ключей схемы. */
export function tableViewSettingsPatch(
    changes: TableViewChanges,
): Pick<
    PortalViewSettingsPatch,
    'reportViewTableGroups' | 'reportViewTableHeader' | 'reportViewQuickPeriods'
> {
    return {
        ...(changes.tableGroups === undefined
            ? {}
            : { reportViewTableGroups: changes.tableGroups }),
        ...(changes.tableHeaderMode === undefined
            ? {}
            : { reportViewTableHeader: changes.tableHeaderMode }),
        ...(changes.quickPeriods === undefined
            ? {}
            : { reportViewQuickPeriods: changes.quickPeriods }),
    };
}

/**
 * Вправе ли пользователь менять вид таблиц портала по умолчанию: только
 * суперпользователь вендора (решение владельца 15.12.2026), строже, чем
 * остальные настройки отчёта.
 */
export function mayEditTableView(
    access: Pick<RequesterAccess, 'isSuperUser'>,
): boolean {
    return access.isSuperUser === true;
}
