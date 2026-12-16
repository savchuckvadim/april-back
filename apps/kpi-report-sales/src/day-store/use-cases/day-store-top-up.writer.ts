import {
    chunked,
    type KpiDaySyncRepository,
    type KpiEventFactInput,
    type KpiEventFactRepository,
} from '@lib/kpi-day-store';
import {
    DAY_STORE_TOP_UP_MARGIN_MS,
    DAY_STORE_TOP_UP_WRITE_CHUNK,
} from '../constants/day-store.const';
import { refreshRowsCounts } from '../lib/day-store-sync.types';
import type {
    DayStoreTopUpProgress,
    DayStoreTopUpProgressStore,
} from '../services/day-store-top-up-progress.store';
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
    /** Сколько мс шла запись: порции, позиция окна, число строк дней. */
    writeMs: number;
}

/** Окно правок запуска: от какого курсора, с какого момента и ID, когда начато. */
export interface DayStoreTopUpWindow {
    /** Курсор окна, ISO. */
    cursor: string;
    /** С какого момента правки (TIMESTAMP_X): курсор минус 6 часов. */
    windowFrom: Date;
    /** Начало первого запуска окна — момент для строки `topup`. */
    windowStartedAt: Date;
    /** С какого ID продолжать правки (0 — окно сначала). */
    startAfter: number;
}

/** Чем пишет дочитка: строки, состояние дней, позиция окна. */
export interface DayStoreTopUpStores {
    facts: KpiEventFactRepository;
    syncs: KpiDaySyncRepository;
    progress: DayStoreTopUpProgressStore;
}

/** Куда пишет дочитка: портал, момент начала запуска, окно правок. */
export interface DayStoreTopUpTarget {
    domain: string;
    portalId: bigint;
    startedAt: Date;
    window: DayStoreTopUpWindow;
}

/**
 * Окно запуска: продолжение сохранённой позиции того же курсора или новое
 * окно от курсора (минус 6 часов), начатое этим запуском.
 */
export function topUpWindowOf(
    cursor: Date,
    startedAt: Date,
    saved: DayStoreTopUpProgress | null,
): DayStoreTopUpWindow {
    if (saved) {
        return {
            cursor: saved.cursor,
            windowFrom: new Date(saved.windowFrom),
            windowStartedAt: new Date(saved.windowStartedAt),
            startAfter: saved.lastId,
        };
    }
    return {
        cursor: cursor.toISOString(),
        windowFrom: new Date(cursor.getTime() - DAY_STORE_TOP_UP_MARGIN_MS),
        windowStartedAt: startedAt,
        startAfter: 0,
    };
}

/**
 * Запись порций одной дочитки: порция — по разнице транзакциями до 1000
 * строк (дни каждого зафиксированного куска копятся сразу — их число строк
 * пересчитают и при сбое посреди порции), после порции правок — позиция
 * окна в Redis. Не @Injectable: живёт один запуск и копит итог.
 */
export class DayStoreTopUpWriter {
    readonly totals: DayStoreTopUpTotals = {
        inserted: 0,
        updated: 0,
        unchanged: 0,
        changedDays: new Set<string>(),
        writeMs: 0,
    };

    constructor(
        private readonly stores: DayStoreTopUpStores,
        private readonly target: DayStoreTopUpTarget,
    ) {}

    /**
     * Пересчитать число строк дней, куда записаны изменения (по
     * зафиксированным кускам — и после сбоя посреди порции); дни по порядку.
     */
    async refreshRowsCounts(): Promise<string[]> {
        const startedAt = Date.now();
        const days = [...this.totals.changedDays].sort();
        try {
            await refreshRowsCounts(this.stores, this.target.portalId, days);
        } finally {
            this.totals.writeMs += Date.now() - startedAt;
        }
        return days;
    }

    /** Обработчик порций читателя: записать порцию и сдвинуть позицию правок. */
    readonly write = async (
        portion: KpiEventFactInput[],
        meta: DayStorePortionMeta,
    ): Promise<void> => {
        const writeStartedAt = Date.now();
        try {
            await this.writePortion(portion, meta);
        } finally {
            this.totals.writeMs += Date.now() - writeStartedAt;
        }
    };

    private async writePortion(
        portion: KpiEventFactInput[],
        meta: DayStorePortionMeta,
    ): Promise<void> {
        const { domain, portalId, startedAt, window } = this.target;
        for (const chunk of chunked(portion, DAY_STORE_TOP_UP_WRITE_CHUNK)) {
            const written = await this.stores.facts.upsertFacts(
                portalId,
                chunk,
                startedAt,
            );
            this.totals.inserted += written.inserted;
            this.totals.updated += written.updated;
            this.totals.unchanged += written.unchanged;
            for (const day of written.changedDays) {
                this.totals.changedDays.add(day);
            }
        }
        if (meta.part === DAY_STORE_UPDATES_PART.modified) {
            await this.stores.progress.set(domain, {
                cursor: window.cursor,
                windowFrom: window.windowFrom.toISOString(),
                windowStartedAt: window.windowStartedAt.toISOString(),
                lastId: meta.lastId,
            });
        }
    }
}
