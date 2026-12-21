import { Injectable } from '@nestjs/common';
import {
    KPI_DAY_SYNC_SOURCE,
    KPI_DAY_SYNC_STATUS,
    KpiDaySyncRepository,
    type KpiDaySheetWriteMark,
} from '@lib/kpi-day-store';

const SOURCE = KPI_DAY_SYNC_SOURCE.sheet;

/**
 * Состояние дней записи в kpi_day_sync (источник `sheet`), ревью 21.12
 * (surface#2, surface#4):
 *  - записан — строк, момент записи (syncedAt = attemptedAt), итог записи
 *    вместе с таблицей и листом, куда записан;
 *  - не записан — ошибка и момент ПОПЫТКИ (attemptedAt), а syncedAt, число
 *    строк и итог — прежние, от последней удачной записи (строки на листе
 *    никуда не делись).
 */
@Injectable()
export class KpiSheetDayStateRecorder {
    constructor(private readonly syncs: KpiDaySyncRepository) {}

    async written(
        portalId: bigint,
        day: string,
        rows: number,
        mark: KpiDaySheetWriteMark,
        now: Date,
    ): Promise<void> {
        await this.syncs.upsertDay(portalId, day, SOURCE, {
            status: KPI_DAY_SYNC_STATUS.ok,
            rowsCount: rows,
            syncedAt: now,
            attemptedAt: now,
            error: null,
        });
        await this.syncs.setSheetWriteMark(portalId, day, mark);
    }

    async failed(
        portalId: bigint,
        day: string,
        error: string,
        now: Date,
    ): Promise<void> {
        const previous = await this.syncs.findDay(portalId, day, SOURCE);
        await this.syncs.upsertDay(portalId, day, SOURCE, {
            status: KPI_DAY_SYNC_STATUS.error,
            rowsCount: previous?.rowsCount ?? 0,
            syncedAt: previous?.syncedAt ?? null,
            attemptedAt: now,
            error,
        });
    }
}
