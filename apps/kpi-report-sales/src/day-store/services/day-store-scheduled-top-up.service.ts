import { Injectable, Logger } from '@nestjs/common';
import {
    KpiDaySyncRepository,
    KpiDayStorePortalResolver,
} from '@lib/kpi-day-store';
import { runAsBackground } from '@lib/core';
import { PortalWorkingHoursService } from '@lib/portal-working-hours';
import {
    DAY_STORE_TOP_UP_CALENDAR_CALL_SOURCE,
    DAY_STORE_TOP_UP_LEAD_MS,
    DAY_STORE_TOP_UP_WINDOW,
} from '../constants/day-store-gate.const';
import { DAY_STORE_LOG_TAG } from '../constants/day-store.const';
import { PortalBackgroundLaneService } from '../../portal-background-lane';
import { portalHourOf, portalToday } from '../lib/day-store-clock.util';
import {
    DAY_STORE_TOP_UP_KIND,
    readTopUpAttempts,
} from '../lib/day-store-top-up-trust.util';
import { DAY_STORE_TOP_UP_TRIGGER } from '../metrics';
import { DayStoreModeReader } from './day-store-mode.reader';
import { DayStoreTopUpRegistry } from './day-store-top-up-registry.service';

const MINUTE_MS = 60 * 1000;

/** Местное время портала внутри грубого окна расписания. */
const inCoarseWindow = (domain: string, now: Date): boolean => {
    const { hour } = portalHourOf(domain, now);
    return (
        hour >= DAY_STORE_TOP_UP_WINDOW.fromHour &&
        hour < DAY_STORE_TOP_UP_WINDOW.toHour
    );
};

/**
 * Дочитка записей по расписанию (решение владельца 22.12.2026): порталам в
 * режиме `on` в рабочее время (и за час до его начала; грубо — 05:00–23:00
 * по поясу портала) раз в N минут
 * (настройка портала, 0 — выключено) подтягиваются свежие записи, чтобы
 * отчёт, открытый утром, не ждал дочитку. Идёт через общий реестр полётов
 * (отчёт присоединяется к идущей дочитке), не через очередь хранилища.
 * Порталы — по одному; к одному Битриксу параллельных запросов нет.
 * Звонки по расписанию не дочитываются. Без bitrix-состояния.
 */
@Injectable()
export class DayStoreScheduledTopUpService {
    private readonly logger = new Logger(DayStoreScheduledTopUpService.name);

    constructor(
        private readonly modes: DayStoreModeReader,
        private readonly portals: KpiDayStorePortalResolver,
        private readonly syncs: KpiDaySyncRepository,
        private readonly registry: DayStoreTopUpRegistry,
        private readonly workingHours: PortalWorkingHoursService,
        private readonly lane: PortalBackgroundLaneService,
    ) {}

    /** Запускает дочитку порталам, которым пора; возвращает их домены. */
    async runDue(now: Date = new Date()): Promise<string[]> {
        const schedules = await this.modes.topUpSchedules();
        const launched: string[] = [];
        for (const { domain, intervalMin } of schedules) {
            if (!intervalMin) continue;
            try {
                if (!(await this.isDue(domain, intervalMin, now))) continue;
                if (await this.topUpInLane(domain)) launched.push(domain);
            } catch (error) {
                this.logger.warn(
                    `${DAY_STORE_LOG_TAG} ${domain}: дочитка по расписанию не запущена — ${(error as Error).message}`,
                );
            }
        }
        return launched;
    }

    /**
     * Дочитка записей под фоновой полосой портала: полоса занята (идёт фон
     * дайджеста или другой фоновый проход) — портал пропущен в этом тике, её
     * попытка не пишется, следующий тик попробует снова; при этом оставляется
     * метка «жду» — фон дайджеста уступает ей полосу (очерёдность). Полоса держится до
     * конца полёта (`start` возвращает его промис — ждём в фоне) и
     * снимается в finally. Вид один (записи) — одновременных видов нет;
     * звонки по расписанию не дочитываются.
     */
    private async topUpInLane(domain: string): Promise<boolean> {
        const result = await this.lane.tryRun(
            domain,
            () =>
                this.registry
                    .of(DAY_STORE_TOP_UP_KIND.events)
                    .start(domain, DAY_STORE_TOP_UP_TRIGGER.schedule),
            { queueIfBusy: true },
        );
        if (!result.ran) {
            this.logger.debug(
                `${DAY_STORE_LOG_TAG} ${domain}: фоновая полоса занята, дочитка по расписанию в этом тике пропущена`,
            );
        }
        return result.ran;
    }

    /**
     * От дешёвого к дорогому: последняя попытка старше интервала (база) →
     * местный час в грубом окне (без Битрикса) → рабочее время сейчас или
     * через час (календарь Битрикса, фоновым классом).
     */
    private async isDue(
        domain: string,
        intervalMin: number,
        now: Date,
    ): Promise<boolean> {
        if (!(await this.attemptIsOld(domain, intervalMin, now))) return false;
        if (!inCoarseWindow(domain, now)) return false;
        return this.isActive(domain, now);
    }

    /** Рабочее время или час до него — вопрос календарю идёт фоновым классом. */
    private isActive(domain: string, now: Date): Promise<boolean> {
        return runAsBackground(
            DAY_STORE_TOP_UP_CALENDAR_CALL_SOURCE,
            async () => {
                const soon = new Date(now.getTime() + DAY_STORE_TOP_UP_LEAD_MS);
                return (
                    (await this.workingHours.isWorkingTime(domain, now)) ||
                    (await this.workingHours.isWorkingTime(domain, soon))
                );
            },
        );
    }

    /** Последняя попытка (удачная или нет) старше интервала. */
    private async attemptIsOld(
        domain: string,
        intervalMin: number,
        now: Date,
    ): Promise<boolean> {
        const portalId = await this.portals.requirePortalId(domain);
        const attempts = await readTopUpAttempts(
            this.syncs,
            portalId,
            portalToday(domain, now),
            DAY_STORE_TOP_UP_KIND.events,
        );
        const last = Math.max(
            attempts.success?.getTime() ?? 0,
            attempts.failure?.getTime() ?? 0,
        );
        return now.getTime() - last >= intervalMin * MINUTE_MS;
    }
}
