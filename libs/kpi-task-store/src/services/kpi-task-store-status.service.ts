import { Injectable } from '@nestjs/common';
import { KpiDayStorePortalResolver } from '@lib/kpi-day-store';
import { withKpiTaskStoreTables } from '../lib/kpi-task-store-errors.util';
import { KpiTaskFactRepository } from '../repositories/kpi-task-fact.repository';
import { KpiTaskSyncRepository } from '../repositories/kpi-task-sync.repository';
import type {
    KpiTaskStoreStatus,
    KpiTaskStoreSyncView,
} from '../types/kpi-task-store-admin.type';
import type { KpiTaskSyncState } from '../types/kpi-task-sync.type';
import { KpiTaskStoreSettingsReader } from './kpi-task-store-settings.reader';

const isoOrNull = (value: Date | null): string | null =>
    value ? value.toISOString() : null;

/** Строка состояния → вид для админки (даты ISO). */
function syncViewOf(state: KpiTaskSyncState): KpiTaskStoreSyncView {
    return {
        groupId: state.groupId,
        cursorChangedAt: isoOrNull(state.cursorChangedAt),
        fullLoadedAt: isoOrNull(state.fullLoadedAt),
        openReloadedAt: isoOrNull(state.openReloadedAt),
        deltaAt: isoOrNull(state.deltaAt),
        status: state.status,
        rowsCount: state.rowsCount,
        error: state.error,
        updatedAt: isoOrNull(state.updatedAt),
    };
}

/**
 * Состояние хранилища задач портала для админки: режим и интервал из
 * настроек, строка загрузки (группа, курсор, отметки полной перечитки,
 * перечитки открытых и дочитки, статус, ошибка), строк в базе, открытых и
 * просроченных сейчас. Только чтение базы, Битрикс не трогается. Таблиц
 * ещё нет — 503 с понятным текстом.
 */
@Injectable()
export class KpiTaskStoreStatusService {
    constructor(
        private readonly portals: KpiDayStorePortalResolver,
        private readonly settings: KpiTaskStoreSettingsReader,
        private readonly syncs: KpiTaskSyncRepository,
        private readonly facts: KpiTaskFactRepository,
    ) {}

    async status(
        domain: string,
        now: Date = new Date(),
    ): Promise<KpiTaskStoreStatus> {
        const portalId = await this.portals.requirePortalId(domain);
        const settings = await this.settings.forDomain(domain);
        const [sync, stats] = await withKpiTaskStoreTables(() =>
            Promise.all([
                this.syncs.find(portalId),
                this.facts.stats(portalId, now),
            ]),
        );
        return {
            domain,
            mode: settings.mode,
            refreshIntervalMin: settings.refreshIntervalMin,
            sync: sync ? syncViewOf(sync) : null,
            ...stats,
            checkedAt: now.toISOString(),
        };
    }
}
