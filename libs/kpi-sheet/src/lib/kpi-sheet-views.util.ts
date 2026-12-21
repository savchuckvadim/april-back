/**
 * Общие части ответов админки: разобранные настройки, сведения о ключе и
 * маршруте, предупреждения по соседним настройкам. Без состояния.
 */
import type { GoogleSheetsClient } from '@lib/google-sheets';
import {
    spreadsheetUrlOf,
    type ReportSheetSettings,
} from '@lib/portal-lib/store/app-settings';
import type { KpiSheetDependencies } from '../services/kpi-sheet-settings.reader';
import type {
    KpiSheetAccountView,
    KpiSheetSettingsView,
} from '../types/kpi-sheet-admin.type';

export function settingsView(
    settings: ReportSheetSettings,
): KpiSheetSettingsView {
    return {
        enabled: settings.enabled,
        spreadsheetRaw: settings.spreadsheetRaw,
        spreadsheetId: settings.spreadsheetId,
        spreadsheetUrl: settings.spreadsheetId
            ? spreadsheetUrlOf(settings.spreadsheetId)
            : null,
        tabName: settings.tabName,
        todayHourly: settings.todayHourly,
        backfillDays: settings.backfillDays,
    };
}

export async function accountView(
    client: GoogleSheetsClient,
): Promise<KpiSheetAccountView> {
    const account = await client.serviceAccount();
    return {
        keyPresent: account.present,
        serviceAccountEmail: account.clientEmail,
        keyProblem: account.problem,
        viaProxy: client.viaProxy(),
    };
}

/** Предупреждения: выключено, нет хранилища, нет планов по дням. */
export function settingsNotes(
    settings: ReportSheetSettings,
    dependencies: KpiSheetDependencies,
): string[] {
    return [
        ...(settings.enabled
            ? []
            : [
                  'Ночная запись выключена — пишется только по кнопке «Записать сейчас».',
              ]),
        ...(dependencies.storeEnabled
            ? []
            : [
                  'Хранилище показателей по дням выключено — числа для таблицы брать неоткуда, дни не запишутся.',
              ]),
        ...(dependencies.plansByDay
            ? []
            : ['Планы по дням выключены — колонок планов на листе не будет.']),
    ];
}
