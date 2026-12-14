import {
    chunked,
    type KpiEventFactInput,
    type KpiEventFactRepository,
} from '@lib/kpi-day-store';
import { DAY_STORE_TOP_UP_WRITE_CHUNK } from '../constants/day-store.const';
import type { DayStoreTopUpProgressStore } from '../services/day-store-top-up-progress.store';
import {
    DAY_STORE_UPDATES_PART,
    type DayStorePortionMeta,
} from './day-store-day.reader';

/** Что записала дочитка (по всем порциям). */
export interface DayStoreTopUpTotals {
    inserted: number;
    updated: number;
    unchanged: number;
    changedDays: Set<string>;
}

/** Куда пишет дочитка: портал, момент её начала, начало окна правок. */
export interface DayStoreTopUpTarget {
    domain: string;
    portalId: bigint;
    startedAt: Date;
    windowFrom: Date;
}

/**
 * Запись порций одной дочитки: порция — по разнице транзакциями до 1000
 * строк, после порции правок — позиция окна в Redis (продолжение в
 * следующий запуск). Не @Injectable: живёт один запуск и копит итог.
 */
export class DayStoreTopUpWriter {
    readonly totals: DayStoreTopUpTotals = {
        inserted: 0,
        updated: 0,
        unchanged: 0,
        changedDays: new Set<string>(),
    };

    constructor(
        private readonly facts: KpiEventFactRepository,
        private readonly progress: DayStoreTopUpProgressStore,
        private readonly target: DayStoreTopUpTarget,
    ) {}

    /** Обработчик порций читателя: записать порцию и сдвинуть позицию правок. */
    readonly write = async (
        portion: KpiEventFactInput[],
        meta: DayStorePortionMeta,
    ): Promise<void> => {
        const { domain, portalId, startedAt, windowFrom } = this.target;
        for (const chunk of chunked(portion, DAY_STORE_TOP_UP_WRITE_CHUNK)) {
            const written = await this.facts.upsertFacts(
                portalId,
                chunk,
                startedAt,
            );
            this.totals.inserted += written.inserted;
            this.totals.updated += written.updated;
            this.totals.unchanged += written.unchanged;
            for (const day of written.changedDays)
                this.totals.changedDays.add(day);
        }
        if (meta.part === DAY_STORE_UPDATES_PART.modified) {
            await this.progress.set(domain, {
                windowFrom: windowFrom.toISOString(),
                lastId: meta.lastId,
            });
        }
    };
}
