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
} from '@lib/kpi-day-store';
import { KPI_SHEET_STATUS_MAX_DAYS } from '../constants/kpi-sheet.const';
import { KPI_SHEET_STATUS_NOTE } from '../constants/kpi-sheet-messages.const';
import {
    kpiSheetDayStatus,
    kpiSheetLastError,
    writtenElsewhere,
} from '../lib/kpi-sheet-day-status.util';
import { accountView, settingsView } from '../lib/kpi-sheet-views.util';
import type {
    KpiSheetPortalItem,
    KpiSheetPortalList,
    KpiSheetStatus,
} from '../types/kpi-sheet-admin.type';
import { KpiSheetSettingsReader } from './kpi-sheet-settings.reader';

const SOURCE = KPI_DAY_SYNC_SOURCE.sheet;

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
        const current = settingsView(settings);
        const dependencies = await this.settings.dependencies(domain);
        const account = await accountView(this.client);
        const states = await this.syncs.listRange(portalId, from, to, SOURCE);
        const byDay = new Map(states.map(state => [state.day, state]));
        const days = enumerateIsoDays(from, to).map(day =>
            kpiSheetDayStatus(day, byDay.get(day), current),
        );
        return {
            domain,
            from,
            to,
            settings: current,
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
        const ok = KPI_DAY_SYNC_STATUS.ok;
        const written = await this.syncs.findLatest(id, SOURCE, {
            status: ok,
            by: 'day',
        });
        const lastAttemptOk = await this.syncs.findLatest(id, SOURCE, {
            status: ok,
            by: 'attempt',
        });
        const failed = await this.syncs.findLatest(id, SOURCE, {
            status: KPI_DAY_SYNC_STATUS.error,
            by: 'attempt',
        });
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
            lastWrittenNote: writtenElsewhere(written?.sheetWrite, view)
                ? KPI_SHEET_STATUS_NOTE.otherTarget
                : null,
            lastError: kpiSheetLastError(failed, lastAttemptOk),
        };
    }
}
