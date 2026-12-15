import { Injectable } from '@nestjs/common';
import {
    KPI_DAY_STORE_STATUS_MAX_DAYS,
    KPI_DAY_SYNC_SOURCE,
    KPI_DAY_VIEW_STATUS,
    type KpiDaySyncSource,
    type KpiDayViewStatus,
} from '../constants/kpi-day-store.const';
import { assertDayRange } from '../lib/kpi-day-range.util';
import { enumerateIsoDays } from '../lib/kpi-day.util';
import { KpiDaySyncRepository } from '../repositories/kpi-day-sync.repository';
import type {
    KpiDayStoreDayStatus,
    KpiDayStoreSourceStatus,
    KpiDayStoreStatus,
} from '../types/kpi-day-store-admin.type';
import type { KpiDaySyncState } from '../types/kpi-day-sync.type';
import { KpiDayStorePortalResolver } from './kpi-day-store-portal.resolver';

/** Строка состояния → день для админки; строки нет — «не загружался». */
function dayStatusOf(
    day: string,
    state: KpiDaySyncState | undefined,
): KpiDayStoreDayStatus {
    if (!state) {
        return {
            day,
            status: KPI_DAY_VIEW_STATUS.missing,
            rowsCount: 0,
            syncedAt: null,
            closed: false,
            closedAt: null,
            error: null,
            check: null,
        };
    }
    return {
        day,
        status: state.status,
        rowsCount: state.rowsCount,
        syncedAt: state.syncedAt?.toISOString() ?? null,
        closed: state.closedAt !== null,
        closedAt: state.closedAt?.toISOString() ?? null,
        error: state.error,
        check: state.checkResult,
    };
}

/**
 * Состояние хранилища по дням для админки: записи и телефония — статус,
 * строки (у телефонии — звонков), когда загружен, закрыт ли, ошибка, итог
 * сверки. Только чтение БД.
 */
@Injectable()
export class KpiDayStoreStatusService {
    constructor(
        private readonly portals: KpiDayStorePortalResolver,
        private readonly syncs: KpiDaySyncRepository,
    ) {}

    async status(
        domain: string,
        from: string,
        to: string,
    ): Promise<KpiDayStoreStatus> {
        assertDayRange(from, to, { days: KPI_DAY_STORE_STATUS_MAX_DAYS });
        const portalId = await this.portals.requirePortalId(domain);
        const [events, calls] = await Promise.all([
            this.sourceStatus(portalId, from, to, KPI_DAY_SYNC_SOURCE.events),
            this.sourceStatus(portalId, from, to, KPI_DAY_SYNC_SOURCE.calls),
        ]);
        return { domain, from, to, ...events, calls };
    }

    /** Дни источника диапазона и сводка. */
    private async sourceStatus(
        portalId: bigint,
        from: string,
        to: string,
        source: KpiDaySyncSource,
    ): Promise<KpiDayStoreSourceStatus> {
        const states = new Map(
            (await this.syncs.listRange(portalId, from, to, source)).map(
                state => [state.day, state],
            ),
        );
        const days = enumerateIsoDays(from, to).map(day =>
            dayStatusOf(day, states.get(day)),
        );
        const countOf = (status: KpiDayViewStatus): number =>
            days.filter(day => day.status === status).length;
        return {
            summary: {
                ok: countOf(KPI_DAY_VIEW_STATUS.ok),
                error: countOf(KPI_DAY_VIEW_STATUS.error),
                missing: countOf(KPI_DAY_VIEW_STATUS.missing),
                closed: days.filter(day => day.closed).length,
                rows: days.reduce((sum, day) => sum + day.rowsCount, 0),
            },
            days,
        };
    }
}
