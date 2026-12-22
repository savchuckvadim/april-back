import { Injectable, Logger } from '@nestjs/common';
import {
    KpiDaySyncRepository,
    KpiDayStorePortalResolver,
} from '@lib/kpi-day-store';
import { PortalWorkingHoursService } from '@lib/portal-working-hours';
import { DAY_STORE_TOP_UP_LEAD_MS } from '../constants/day-store-gate.const';
import { DAY_STORE_LOG_TAG } from '../constants/day-store.const';
import { portalToday } from '../lib/day-store-clock.util';
import {
    DAY_STORE_TOP_UP_KIND,
    readTopUpAttempts,
} from '../lib/day-store-top-up-trust.util';
import { DayStoreModeReader } from './day-store-mode.reader';
import { DayStoreTopUpRegistry } from './day-store-top-up-registry.service';

const MINUTE_MS = 60 * 1000;

/**
 * Дочитка записей по расписанию (решение владельца 22.12.2026): порталам в
 * режиме `on` в рабочее время (и за час до его начала) раз в N минут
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
    ) {}

    /** Запускает дочитку порталам, которым пора; возвращает их домены. */
    async runDue(now: Date = new Date()): Promise<string[]> {
        const schedules = await this.modes.topUpSchedules();
        const launched: string[] = [];
        for (const { domain, intervalMin } of schedules) {
            if (!intervalMin) continue;
            try {
                if (!(await this.isDue(domain, intervalMin, now))) continue;
                await this.registry
                    .of(DAY_STORE_TOP_UP_KIND.events)
                    .start(domain);
                launched.push(domain);
            } catch (error) {
                this.logger.warn(
                    `${DAY_STORE_LOG_TAG} ${domain}: дочитка по расписанию не запущена — ${(error as Error).message}`,
                );
            }
        }
        return launched;
    }

    /** Рабочее время (или час до него) и последняя попытка старше интервала. */
    private async isDue(
        domain: string,
        intervalMin: number,
        now: Date,
    ): Promise<boolean> {
        const soon = new Date(now.getTime() + DAY_STORE_TOP_UP_LEAD_MS);
        const active =
            (await this.workingHours.isWorkingTime(domain, now)) ||
            (await this.workingHours.isWorkingTime(domain, soon));
        if (!active) return false;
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
