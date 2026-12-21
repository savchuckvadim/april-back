import { Injectable } from '@nestjs/common';
import { GoogleSheetsClient } from '@lib/google-sheets';
import type { ReportSheetSettings } from '@lib/portal-lib/store/app-settings';
import {
    assertDayRange,
    enumerateIsoDays,
    KPI_DAY_SYNC_SOURCE,
    KPI_DAY_SYNC_STATUS,
    KPI_DAY_VIEW_STATUS,
    KpiDayStorePortalResolver,
    KpiDaySyncRepository,
    type KpiDaySyncState,
} from '@lib/kpi-day-store';
import { KPI_SHEET_STATUS_MAX_DAYS } from '../constants/kpi-sheet.const';
import { accountView, settingsView } from '../lib/kpi-sheet-views.util';
import type {
    KpiSheetDayStatus,
    KpiSheetLastError,
    KpiSheetPortalItem,
    KpiSheetPortalList,
    KpiSheetStatus,
} from '../types/kpi-sheet-admin.type';
import { KpiSheetSettingsReader } from './kpi-sheet-settings.reader';

const SOURCE = KPI_DAY_SYNC_SOURCE.sheet;

function dayStatus(
    day: string,
    state: KpiDaySyncState | undefined,
): KpiSheetDayStatus {
    if (!state) {
        return {
            day,
            status: KPI_DAY_VIEW_STATUS.missing,
            rowsCount: 0,
            syncedAt: null,
            error: null,
            write: null,
        };
    }
    return {
        day,
        status: state.status,
        rowsCount: state.rowsCount,
        syncedAt: state.syncedAt?.toISOString() ?? null,
        error: state.error,
        write: state.sheetWrite ?? null,
    };
}

/**
 * Состояние записи в Google-таблицу для админки: настройки портала, ключ и
 * маршрут, дни из kpi_day_sync (источник `sheet`) и общий список порталов
 * с таблицами. Только база и файл ключа — к Google не ходит.
 */
@Injectable()
export class KpiSheetStatusService {
    constructor(
        private readonly settings: KpiSheetSettingsReader,
        private readonly portals: KpiDayStorePortalResolver,
        private readonly syncs: KpiDaySyncRepository,
        private readonly client: GoogleSheetsClient,
    ) {}

    async status(
        domain: string,
        from: string,
        to: string,
    ): Promise<KpiSheetStatus> {
        const portalId = await this.portals.requirePortalId(domain);
        assertDayRange(from, to, { days: KPI_SHEET_STATUS_MAX_DAYS });
        const settings = await this.settings.forDomain(domain);
        const dependencies = await this.settings.dependencies(domain);
        const account = await accountView(this.client);
        const states = await this.syncs.listRange(portalId, from, to, SOURCE);
        const byDay = new Map(states.map(state => [state.day, state]));
        const days = enumerateIsoDays(from, to).map(day =>
            dayStatus(day, byDay.get(day)),
        );
        return {
            domain,
            from,
            to,
            settings: settingsView(settings),
            ...account,
            storeEnabled: dependencies.storeEnabled,
            plansByDay: dependencies.plansByDay,
            summary: {
                ok: days.filter(item => item.status === KPI_DAY_VIEW_STATUS.ok)
                    .length,
                error: days.filter(
                    item => item.status === KPI_DAY_VIEW_STATUS.error,
                ).length,
                missing: days.filter(
                    item => item.status === KPI_DAY_VIEW_STATUS.missing,
                ).length,
                rows: days.reduce((sum, item) => sum + item.rowsCount, 0),
            },
            days,
        };
    }

    /** Порталы, у которых запись включена или таблица указана. */
    async list(): Promise<KpiSheetPortalList> {
        const configured = await this.settings.listConfigured();
        const portals: KpiSheetPortalItem[] = [];
        for (const item of configured) {
            portals.push(
                await this.portalItem(
                    item.portalId,
                    item.domain,
                    item.settings,
                ),
            );
        }
        return { ...(await accountView(this.client)), portals };
    }

    private async portalItem(
        portalId: number,
        domain: string,
        settings: ReportSheetSettings,
    ): Promise<KpiSheetPortalItem> {
        const id = BigInt(portalId);
        const written = await this.syncs.findLatestDay(
            id,
            SOURCE,
            KPI_DAY_SYNC_STATUS.ok,
        );
        const failed = await this.syncs.findLatestDay(
            id,
            SOURCE,
            KPI_DAY_SYNC_STATUS.error,
        );
        const view = settingsView(settings);
        return {
            portalId,
            domain,
            enabled: view.enabled,
            spreadsheetId: view.spreadsheetId,
            spreadsheetUrl: view.spreadsheetUrl,
            tabName: view.tabName,
            todayHourly: view.todayHourly,
            lastWrittenDay: written?.day ?? null,
            lastWrittenAt: written?.syncedAt?.toISOString() ?? null,
            lastError: lastErrorOf(written, failed),
        };
    }
}

/** Ошибка, не перекрытая более поздним записанным днём; иначе null. */
function lastErrorOf(
    written: KpiDaySyncState | null,
    failed: KpiDaySyncState | null,
): KpiSheetLastError | null {
    if (!failed || (written && written.day > failed.day)) return null;
    return {
        day: failed.day,
        at: failed.attemptedAt?.toISOString() ?? null,
        error: failed.error ?? '',
    };
}
