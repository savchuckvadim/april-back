import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import { BxDepartmentStructureService } from '@lib/bx-department';
import { runAsBackground, runAsCallSource } from '@lib/core/call-context';
import { PortalWorkingHoursService } from '@lib/portal-working-hours';
import { DAY_STORE_TOP_UP_WINDOW } from '../../day-store/constants/day-store-gate.const';
import {
    portalHourOf,
    portalToday,
} from '../../day-store/lib/day-store-clock.util';
import { DayStoreTopUpRegistry } from '../../day-store/services/day-store-top-up-registry.service';
import { PortalBackgroundLaneService } from '../../portal-background-lane';
import { DayStoreReportSource } from '../../day-store/report-source/day-store-report.source';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import { SalesRosterReader } from '../../shared/lib/sales-roster.reader';
import { DigestPartitionCacheService } from '../cache/digest-partition-cache.service';
import { KPI_DIGEST_LOG_TAG } from '../constants/digest.const';
import {
    KPI_DIGEST_OVERDUE_ROSTER_INTERVALS,
    KPI_DIGEST_OVERDUE_ROSTER_MAX_TTL_SECONDS,
    KPI_DIGEST_REFRESH_CALENDAR_CALL_SOURCE,
    KPI_DIGEST_REFRESH_CALL_OPERATION,
    KPI_DIGEST_REFRESH_CALL_SOURCE,
    KPI_DIGEST_REFRESH_LEAD_MS,
    KPI_DIGEST_REFRESH_REUSE_MS,
    KPI_DIGEST_REFRESH_TICK_SLACK_MS,
} from '../constants/digest-refresh.const';
import {
    readDigestRefreshState,
    writeDigestRefreshState,
} from '../lib/digest-refresh-state.util';
import { isDigestRecountAfter } from '../lib/digest-recount-stamp.util';
import { DigestUseCase } from '../use-cases/digest.use-case';
import { KpiTaskStoreSource } from '../../task-store/source';
import { DigestBuildLockService } from './digest-build-lock.service';
import { DigestRefreshSettingsReader } from './digest-refresh-settings.reader';
import { DigestTasksSettingsReader } from './digest-tasks-settings.reader';

const MINUTE_MS = 60 * 1000;

/**
 * Фоновое обновление готовой копии сегодняшнего дайджеста (решение
 * владельца 22.12.2026): порталам с режимом хранилища `on` и интервалом
 * `digest_refresh_interval_min` больше 0 — в рабочее время портала и за час
 * до его начала (грубо — окно дочитки хранилища по местному времени) раз в N
 * минут пересобираются общие части дня, задачи по ответственным и снимок
 * «просрочено» по ростеру. ФОН: с паузами, без признака «ждёт человек», не
 * в очереди дайджеста (она одна на процесс для всех порталов). Порталы — по
 * одному; ошибка портала не мешает остальным. Попытка (удачная или нет)
 * фиксируется в начале — упавший портал не долбят каждую минуту.
 * Без bitrix-состояния: Битрикс — через PBXService внутри DigestUseCase.
 */
@Injectable()
export class DigestRefreshService {
    private readonly logger = new Logger(DigestRefreshService.name);

    constructor(
        private readonly settings: DigestRefreshSettingsReader,
        private readonly partitions: DigestPartitionCacheService,
        private readonly pbx: PBXService,
        private readonly structure: BxDepartmentStructureService,
        private readonly workingHours: PortalWorkingHoursService,
        private readonly tasksSettings: DigestTasksSettingsReader,
        private readonly dayStore: DayStoreReportSource,
        private readonly buildLocks: DigestBuildLockService,
        private readonly lane: PortalBackgroundLaneService,
        private readonly topUps: DayStoreTopUpRegistry,
        private readonly taskStore: KpiTaskStoreSource,
    ) {}

    /**
     * Обновляет порталы, которым пора; возвращает их домены. Обход
     * последовательный и долгий, поэтому «сейчас» берётся заново для каждого
     * портала (`clock` — для тестов).
     */
    async runDue(clock: () => Date = () => new Date()): Promise<string[]> {
        const schedules = await this.settings.schedules();
        const refreshed: string[] = [];
        for (const { domain, intervalMin } of schedules) {
            try {
                const now = clock();
                if (!(await this.isDue(domain, intervalMin, now))) continue;
                if (await this.refreshInLane(domain, intervalMin, now)) {
                    refreshed.push(domain);
                }
            } catch (error) {
                this.logger.warn(
                    `${KPI_DIGEST_LOG_TAG} ${domain}: обновление готовой копии не удалось — ${(error as Error).message}`,
                );
            }
        }
        return refreshed;
    }

    /**
     * Проход портала под его фоновой полосой. Полоса занята или по порталу
     * идёт дочитка хранилища (любого вида: расписание, ворота отчёта,
     * открытие приложения, Google-таблица) — портал пропущен в этом тике БЕЗ
     * записи попытки: следующий минутный тик попробует снова. Очерёдность:
     * если дочитка по расписанию этого портала ждёт полосу (оставила метку),
     * фон уступает ей — иначе при проходе, равном интервалу, дайджест брал бы
     * полосу на каждом тике, а дочитка не шла бы никогда.
     */
    private async refreshInLane(
        domain: string,
        intervalMin: number,
        now: Date,
    ): Promise<boolean> {
        const result = await this.lane.tryRun(
            domain,
            async () => {
                if (this.topUps.hasRunning(domain)) return false;
                await this.refreshPortal(domain, intervalMin, now);
                return true;
            },
            { yieldToQueue: true },
        );
        const done = result.ran && result.value;
        if (!done) {
            this.logger.debug(
                `${KPI_DIGEST_LOG_TAG} ${domain}: фоновая полоса или дочитка хранилища заняты, обновление копии в этом тике пропущено`,
            );
        }
        return done;
    }

    /** От дешёвого к дорогому: попытка старше интервала → окно часов → график. */
    private async isDue(
        domain: string,
        intervalMin: number,
        now: Date,
    ): Promise<boolean> {
        if (!(await this.attemptIsOld(domain, intervalMin, now))) return false;
        const { hour } = portalHourOf(domain, now);
        if (
            hour < DAY_STORE_TOP_UP_WINDOW.fromHour ||
            hour >= DAY_STORE_TOP_UP_WINDOW.toHour
        ) {
            return false;
        }
        return runAsBackground(
            KPI_DIGEST_REFRESH_CALENDAR_CALL_SOURCE,
            async () => {
                const soon = new Date(
                    now.getTime() + KPI_DIGEST_REFRESH_LEAD_MS,
                );
                return (
                    (await this.workingHours.isWorkingTime(domain, now)) ||
                    (await this.workingHours.isWorkingTime(domain, soon))
                );
            },
        );
    }

    private async attemptIsOld(
        domain: string,
        intervalMin: number,
        now: Date,
    ): Promise<boolean> {
        const state = await readDigestRefreshState(this.partitions, domain);
        const last = state ? Date.parse(state.at) : NaN;
        if (!Number.isFinite(last)) return true;
        return (
            now.getTime() - last >=
            intervalMin * MINUTE_MS - KPI_DIGEST_REFRESH_TICK_SLACK_MS
        );
    }

    private async refreshPortal(
        domain: string,
        intervalMin: number,
        now: Date,
    ): Promise<void> {
        // Попытка — в начале; удачное обновление (okAt) — в конце: по нему
        // открытие человеком решает, жив ли фон (см. isDigestRefreshHealthy).
        const previous = await readDigestRefreshState(this.partitions, domain);
        await writeDigestRefreshState(this.partitions, domain, {
            at: now.toISOString(),
            okAt: previous?.okAt,
        });
        await runAsCallSource(
            KPI_DIGEST_REFRESH_CALL_SOURCE,
            KPI_DIGEST_REFRESH_CALL_OPERATION,
            async () => {
                const roster = await this.rosterOf(domain);
                const useCase = new DigestUseCase();
                // Запись частей — под защитой «Пересчитать»: если по дню
                // началась она после начала этого прохода, фон не пишет.
                const date = portalToday(domain, now) as IsoDate;
                const startedAt = now.getTime();
                await useCase.init(
                    domain,
                    this.pbx,
                    this.partitions.guarded(() =>
                        isDigestRecountAfter(
                            this.partitions,
                            domain,
                            date,
                            startedAt,
                        ),
                    ),
                    undefined,
                    this.tasksSettings,
                    this.dayStore,
                    this.buildLocks,
                    this.taskStore,
                );
                await useCase.refreshToday({
                    date,
                    now,
                    freshSince: now.getTime() - KPI_DIGEST_REFRESH_REUSE_MS,
                    roster,
                    overdueTtlSeconds: Math.min(
                        KPI_DIGEST_OVERDUE_ROSTER_MAX_TTL_SECONDS,
                        intervalMin * 60 * KPI_DIGEST_OVERDUE_ROSTER_INTERVALS,
                    ),
                });
            },
        );
        await writeDigestRefreshState(this.partitions, domain, {
            at: now.toISOString(),
            okAt: new Date().toISOString(),
        });
    }

    /**
     * Ростер отделов продаж; сбой структуры (мультирежим, Битрикс) не срывает
     * обновление портала — пустой ростер: «просрочено» по ростеру
     * пропускается, задачи — по ответственным дня.
     */
    private async rosterOf(domain: string): Promise<number[]> {
        try {
            const users = await new SalesRosterReader(this.structure).users(
                domain,
            );
            return users.map(user => Number(user.ID));
        } catch (error) {
            this.logger.warn(
                `${KPI_DIGEST_LOG_TAG} ${domain}: ростер отделов продаж не прочитан, обновление без него — ${(error as Error).message}`,
            );
            return [];
        }
    }
}
