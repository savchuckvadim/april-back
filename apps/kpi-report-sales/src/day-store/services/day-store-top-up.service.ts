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
    DAY_STORE_LOCK_KIND,
    DAY_STORE_LOG_TAG,
} from '../constants/day-store.const';
import {
    bitrixLocalDateTime,
    portalTimeZone,
} from '../lib/day-store-clock.util';
import { resolveDayStoreListFields } from '../lib/day-store-list-fields.util';
import { topUpNotes, topUpTimingText } from '../lib/day-store-log.util';
import {
    UNKNOWN_APP_USER_ZONE,
    topUpMarginOf,
    topUpMarginText,
} from '../lib/day-store-top-up-margin.util';
import {
    DAY_STORE_SYNC_OUTCOME,
    type DayStoreDayResult,
    type DayStoreSyncOptions,
} from '../lib/day-store-sync.types';
import {
    DayStoreTopUpRunner,
    type DayStoreTopUpRun,
    type DayStoreTopUpStep,
} from '../lib/day-store-top-up.runner';
import {
    DayStoreDayReader,
    type DayStoreUpdatesRead,
} from '../use-cases/day-store-day.reader';
import {
    DayStoreTopUpWriter,
    newTopUpWindow,
    resumedTopUpWindow,
    topUpWindowMargin,
    type DayStoreTopUpWindow,
} from '../use-cases/day-store-top-up.writer';
import {
    DayStoreAppUserZoneStore,
    type DayStoreCurrentUserApi,
} from './day-store-app-user-zone.store';
import { DayStoreLockService } from './day-store-lock.service';
import { DayStoreSyncService } from './day-store-sync.service';
import { DayStoreTopUpProgressStore } from './day-store-top-up-progress.store';

/**
 * Дочитка хранилища (вместо перечитки сегодняшнего дня): новые записи
 * портала `>ID` последнего элемента в хранилище — без фильтра по дате
 * события, каждая ложится в свой день, — и правки `>=TIMESTAMP_X` с начала
 * окна (МЕСТНОЕ время портала; курсор минус запас по поясу пользователя
 * приложения: личный пояс задан — разница поясов плюс 15 минут, пояс не
 * задан или не известен — 6 часов). Позиция окна правок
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
 * затирают; позиция не снялась — курсор не двигается. Ход (троттлинг по
 * моменту попытки, замок, курсор и последний id — после замка, первый
 * курсор) — общий с телефонией (`DayStoreTopUpRunner`).
 */
@Injectable()
export class DayStoreTopUpService {
    private readonly logger = new Logger(DayStoreTopUpService.name);
    private readonly runner: DayStoreTopUpRunner;
    private readonly step: DayStoreTopUpStep;

    constructor(
        private readonly pbx: PBXService,
        portals: KpiDayStorePortalResolver,
        private readonly facts: KpiEventFactRepository,
        private readonly syncs: KpiDaySyncRepository,
        locks: DayStoreLockService,
        sync: DayStoreSyncService,
        private readonly progress: DayStoreTopUpProgressStore,
        private readonly userZones: DayStoreAppUserZoneStore,
    ) {
        this.runner = new DayStoreTopUpRunner({
            portals,
            syncs,
            locks,
            logger: this.logger,
        });
        this.step = {
            title: 'дочитка',
            lockKind: DAY_STORE_LOCK_KIND.topUp,
            sources: {
                cursor: KPI_DAY_SYNC_SOURCE.topup,
                first: KPI_DAY_SYNC_SOURCE.events,
                error: KPI_DAY_SYNC_SOURCE.topupError,
            },
            fullLoadToday: (run, now) =>
                sync.syncDay(run.domain, run.today, {
                    now,
                    noLockWait: run.noLockWait,
                }),
            readAndWrite: (run, cursor) => this.readAndWrite(run, cursor),
        };
    }

    /** Дочитать портал (сегодня и записи задним числом). */
    topUp(
        domain: string,
        options: Pick<DayStoreSyncOptions, 'now' | 'noLockWait'> = {},
    ): Promise<DayStoreDayResult> {
        return this.runner.run(
            domain,
            this.step,
            options.now ?? (() => new Date()),
            options.noLockWait === true,
        );
    }

    /**
     * Чтение порциями с записью каждой порции; окно правок — продолжение
     * позиции того же курсора или новое. Окно закрыто и позиция снята —
     * курсор (строка `topup`) сдвигается на начало ПЕРВОГО запуска окна.
     */
    private async readAndWrite(
        run: DayStoreTopUpRun,
        cursor: Date,
    ): Promise<DayStoreDayResult> {
        const preparedFrom = Date.now();
        // Записей портала нет (дни были пустые) — от курсора, без части новых.
        const afterId = await this.facts.maxElementId(run.portalId);
        const saved = await this.progress.resume(run.domain, cursor);
        const { PortalModel, bitrix } = await this.pbx.init(run.domain);
        const window = saved
            ? resumedTopUpWindow(saved)
            : await this.newWindow(run, cursor, bitrix.user);
        const reader = new DayStoreDayReader(
            bitrix.api,
            resolveDayStoreListFields(PortalModel),
        );
        const writer = new DayStoreTopUpWriter(
            { facts: this.facts, syncs: this.syncs, progress: this.progress },
            { ...run, window },
        );
        const prepareMs = Date.now() - preparedFrom;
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
        const notes =
            `${topUpNotes(writer.totals, read.issues, days)}; ` +
            `${topUpMarginText(topUpWindowMargin(window))}; ` +
            topUpTimingText({
                prepareMs,
                addedMs: read.readMs.added,
                modifiedMs: read.readMs.modified,
                writeMs: writer.totals.writeMs,
            });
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

    /**
     * Новое окно: запас по поясу пользователя приложения (кэш на час или
     * один `user.current`); разница поясов — на момент запроса (начало
     * запуска), а не курсора. Пояс не задан или не известен — 6 часов.
     */
    private async newWindow(
        run: DayStoreTopUpRun,
        cursor: Date,
        users: DayStoreCurrentUserApi,
    ): Promise<DayStoreTopUpWindow> {
        const zone = await this.userZones
            .zoneOf(run.domain, users)
            .catch(() => UNKNOWN_APP_USER_ZONE);
        const margin = topUpMarginOf(
            zone,
            portalTimeZone(run.domain),
            run.startedAt,
        );
        return newTopUpWindow(cursor, run.startedAt, margin);
    }

    /** Неполная дочитка: warn и `topup_error`, курсор не двигается. */
    private async partial(
        run: DayStoreTopUpRun,
        rows: number,
        message: string,
    ): Promise<DayStoreDayResult> {
        await this.runner.fail(this.step, run, message, 'warn');
        return {
            day: run.today,
            outcome: DAY_STORE_SYNC_OUTCOME.partial,
            rows,
        };
    }
}
