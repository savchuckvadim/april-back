import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import {
    KPI_DAY_SYNC_SOURCE,
    KPI_DAY_SYNC_STATUS,
    KpiDaySyncRepository,
    KpiDayStorePortalResolver,
    KpiEventFactRepository,
} from '@lib/kpi-day-store';
import {
    DAY_STORE_LOCK_WAIT,
    DAY_STORE_LOG_TAG,
} from '../constants/day-store.const';
import {
    bitrixLocalDateTime,
    isTodayThrottled,
    portalToday,
} from '../lib/day-store-clock.util';
import { resolveDayStoreListFields } from '../lib/day-store-list-fields.util';
import { topUpNotes } from '../lib/day-store-log.util';
import {
    DAY_STORE_SYNC_OUTCOME,
    type DayStoreDayResult,
    type DayStoreSyncOptions,
} from '../lib/day-store-sync.types';
import {
    DayStoreDayReader,
    type DayStoreUpdatesRead,
} from '../use-cases/day-store-day.reader';
import {
    DayStoreTopUpWriter,
    topUpWindowOf,
} from '../use-cases/day-store-top-up.writer';
import { DayStoreLockService } from './day-store-lock.service';
import { DayStoreSyncService } from './day-store-sync.service';
import { DayStoreTopUpProgressStore } from './day-store-top-up-progress.store';

/** Один запуск дочитки: портал, сегодняшний день портала, момент начала. */
interface TopUpRun {
    domain: string;
    portalId: bigint;
    today: string;
    startedAt: Date;
}

/** Уровень журнала неудачи: сбой — error, неполная дочитка — warn. */
type TopUpFailLevel = 'error' | 'warn';

/**
 * Дочитка хранилища (вместо перечитки сегодняшнего дня): новые записи
 * портала `>ID` последнего элемента в хранилище — без фильтра по дате
 * события, каждая ложится в свой день, — и правки `>=TIMESTAMP_X` с начала
 * окна (курсор минус 6 часов, МЕСТНОЕ время портала). Позиция окна правок
 * (курсор, начало окна, начало первого запуска, последний ID) живёт между
 * запусками в Redis: неполный запуск продолжается, а не перечитывает окно
 * сначала; окно закрыто — курсор ставится на начало ПЕРВОГО запуска окна
 * (правки между запусками попадут в следующее окно). Запись — по
 * разнице транзакциями до 1000 строк, без удаления строк дня; статус `ok`
 * дням дочитка не ставит, только их число строк.
 *
 * Курсор — строки kpi_day_sync `topup` (момент начала каждой удачной
 * дочитки); первый курсор — начало САМОЙ РАННЕЙ полной загрузки портала
 * (даже если её дни были пустые — тогда без части новых элементов);
 * полных загрузок нет — полная загрузка сегодня, её начало — курсор.
 * Неудача и неполная дочитка пишутся в `topup_error`, удачную строку не
 * затирают; позиция не снялась — курсор не двигается. Попытка — не чаще
 * раза в 5 минут (по моменту попытки, не курсору); замок записи — на портал.
 */
@Injectable()
export class DayStoreTopUpService {
    private readonly logger = new Logger(DayStoreTopUpService.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly portals: KpiDayStorePortalResolver,
        private readonly facts: KpiEventFactRepository,
        private readonly syncs: KpiDaySyncRepository,
        private readonly locks: DayStoreLockService,
        private readonly sync: DayStoreSyncService,
        private readonly progress: DayStoreTopUpProgressStore,
    ) {}

    /** Дочитать портал (сегодня и записи задним числом). */
    async topUp(
        domain: string,
        options: Pick<DayStoreSyncOptions, 'now'> = {},
    ): Promise<DayStoreDayResult> {
        const now = options.now ?? (() => new Date());
        const portalId = await this.portals.requirePortalId(domain);
        const today = portalToday(domain, now());
        if (await this.throttled(portalId, today, now())) {
            return {
                day: today,
                outcome: DAY_STORE_SYNC_OUTCOME.throttled,
                rows: 0,
            };
        }
        const cursor =
            (await this.syncs.latestSyncedAt(
                portalId,
                KPI_DAY_SYNC_SOURCE.topup,
            )) ??
            (await this.syncs.earliestSyncedAt(
                portalId,
                KPI_DAY_SYNC_SOURCE.events,
            ));
        if (cursor === null)
            return this.initialize(domain, portalId, today, now);
        // Записей портала нет (дни были пустые) — всё равно от курсора, без части новых.
        const afterId = await this.facts.maxElementId(portalId);
        const run: TopUpRun = { domain, portalId, today, startedAt: now() };
        const lock = await this.locks.acquire(domain, DAY_STORE_LOCK_WAIT);
        if (!lock)
            return this.fail(run, 'замок записи портала занят дольше 5 минут');
        try {
            return await this.readAndWrite(run, afterId, cursor);
        } catch (error) {
            return await this.fail(
                run,
                error instanceof Error ? error.message : String(error),
            );
        } finally {
            await this.locks.release(lock);
        }
    }

    /** Попытка за сегодня (удачная или нет) была меньше 5 минут назад. */
    private async throttled(
        portalId: bigint,
        today: string,
        now: Date,
    ): Promise<boolean> {
        const attempts = await Promise.all([
            this.syncs.findDay(portalId, today, KPI_DAY_SYNC_SOURCE.topup),
            this.syncs.findDay(portalId, today, KPI_DAY_SYNC_SOURCE.topupError),
        ]);
        return attempts.some(state =>
            isTodayThrottled(state?.attemptedAt ?? null, now),
        );
    }

    /**
     * Чтение порциями с записью каждой порции; окно правок — продолжение
     * позиции того же курсора или новое. Окно закрыто и позиция снята —
     * курсор (строка `topup`) сдвигается на начало ПЕРВОГО запуска окна.
     */
    private async readAndWrite(
        run: TopUpRun,
        afterId: number | null,
        cursor: Date,
    ): Promise<DayStoreDayResult> {
        const saved = await this.progress.resume(run.domain, cursor);
        const window = topUpWindowOf(cursor, run.startedAt, saved);
        const { PortalModel, bitrix } = await this.pbx.init(run.domain);
        const reader = new DayStoreDayReader(
            bitrix.api,
            resolveDayStoreListFields(PortalModel),
        );
        const writer = new DayStoreTopUpWriter(
            { facts: this.facts, syncs: this.syncs, progress: this.progress },
            { ...run, window },
        );
        let read: DayStoreUpdatesRead;
        try {
            read = await reader.readUpdates(
                {
                    afterId,
                    modifiedSinceLocal: bitrixLocalDateTime(
                        run.domain,
                        window.windowFrom,
                    ),
                    modifiedStartAfter: window.startAfter,
                },
                writer.write,
            );
        } catch (error) {
            // Сбой посреди порции: дни зафиксированных кусков всё равно пересчитать.
            await writer.refreshRowsCounts().catch(() => undefined);
            throw error;
        }
        const days = await writer.refreshRowsCounts();
        const rows = writer.totals.inserted + writer.totals.updated;
        const notes = topUpNotes(writer.totals, read.issues, days);
        if (!read.complete) {
            return this.partial(
                run,
                rows,
                `неполная: порции кончились — продолжение в следующий запуск; ${notes}`,
            );
        }
        if (!(await this.progress.clear(run.domain))) {
            return this.partial(
                run,
                rows,
                `позиция правок не снята — курсор не сдвинут; ${notes}`,
            );
        }
        await this.syncs.upsertDay(
            run.portalId,
            run.today,
            KPI_DAY_SYNC_SOURCE.topup,
            {
                status: KPI_DAY_SYNC_STATUS.ok,
                rowsCount: rows,
                syncedAt: window.windowStartedAt,
                attemptedAt: run.startedAt,
                error: null,
            },
        );
        const added =
            afterId === null
                ? 'записей в хранилище нет'
                : `после id ${afterId}`;
        this.logger.log(
            `${DAY_STORE_LOG_TAG} ${run.domain} дочитка: ${added}, правки с ` +
                `${window.windowFrom.toISOString()} — ${notes}`,
        );
        return { day: run.today, outcome: DAY_STORE_SYNC_OUTCOME.ok, rows };
    }

    /** Неполная дочитка: warn и `topup_error`, курсор не двигается. */
    private async partial(
        run: TopUpRun,
        rows: number,
        message: string,
    ): Promise<DayStoreDayResult> {
        await this.fail(run, message, 'warn');
        return {
            day: run.today,
            outcome: DAY_STORE_SYNC_OUTCOME.partial,
            rows,
        };
    }

    /** Неудача или неполная дочитка: журнал и строка `topup_error` (удачную не трогаем). */
    private async fail(
        run: TopUpRun,
        message: string,
        level: TopUpFailLevel = 'error',
    ): Promise<DayStoreDayResult> {
        this.logger[level](
            `${DAY_STORE_LOG_TAG} ${run.domain} дочитка: ${message}`,
        );
        await this.syncs
            .upsertDay(
                run.portalId,
                run.today,
                KPI_DAY_SYNC_SOURCE.topupError,
                {
                    status: KPI_DAY_SYNC_STATUS.error,
                    rowsCount: 0,
                    syncedAt: run.startedAt,
                    error: message,
                },
            )
            .catch(() => undefined);
        return {
            day: run.today,
            outcome: DAY_STORE_SYNC_OUTCOME.error,
            rows: 0,
            message,
        };
    }

    /**
     * Полных загрузок нет: полная загрузка сегодня, её начало — первый
     * курсор. Не удалось (в т. ч. занято или недавно пробовали) — сбой.
     */
    private async initialize(
        domain: string,
        portalId: bigint,
        today: string,
        now: () => Date,
    ): Promise<DayStoreDayResult> {
        const startedAt = now();
        const result = await this.sync.syncDay(domain, today, { now });
        if (result.outcome !== DAY_STORE_SYNC_OUTCOME.ok) {
            const reason = result.message ? ` (${result.message})` : '';
            return {
                ...result,
                outcome: DAY_STORE_SYNC_OUTCOME.error,
                message: `первый курсор дочитки не заведён: полная загрузка дня — ${result.outcome}${reason}`,
            };
        }
        await this.syncs.upsertDay(portalId, today, KPI_DAY_SYNC_SOURCE.topup, {
            status: KPI_DAY_SYNC_STATUS.ok,
            rowsCount: result.rows,
            syncedAt: startedAt,
            error: null,
        });
        return { ...result, outcome: DAY_STORE_SYNC_OUTCOME.fullLoad };
    }
}
