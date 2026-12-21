import { Injectable, Logger } from '@nestjs/common';
import { portalToday } from '../../../day-store/lib/day-store-clock.util';
import { PLAN_DAYS_LOG_TAG } from '../constants/plan-days.const';
import type { PlanPeriodResult } from '../domain/plan-days.types';
import {
    PlanCalcService,
    type PlanPeriodDetailed,
    type PlanPeriodRequest,
} from './plan-calc.service';
import { PlanDaysRepository } from './plan-days.repository';
import { PlanFieldsSyncService } from './plan-fields-sync.service';
import { PlanJournalService } from './plan-journal.service';
import { PlansByDayReader } from './plans-by-day.reader';

export type {
    PlanPeriodDetailed,
    PlanPeriodRequest,
} from './plan-calc.service';

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/**
 * Сервис плана — ОДНА точка входа на всё приложение: отчёт, дайджест и
 * отчёт сотрудника (через ручку периода), календарь месяца, AI-аналитика,
 * отчёт собственнику берут план отсюда, когда на портале включены планы
 * по дням (`report_plans_by_day`).
 *
 * Порядок: настройка (её проверяет вызывающий или `calculateIfEnabled`) →
 * портал → первый перенос полей пользователя, если его не было
 * (`PlanFieldsSyncService`) → журнал сохранений старым окном планов под
 * замком зеркала, одна попытка (`PlanJournalService`; сбой — расчёт без
 * журнала) → расчёт (`PlanCalcService`: кэш, нормы, дни, правки, рабочий
 * календарь). Без bitrix-состояния.
 */
@Injectable()
export class PlanPeriodService {
    private readonly logger = new Logger(PlanPeriodService.name);

    constructor(
        private readonly settings: PlansByDayReader,
        private readonly repository: PlanDaysRepository,
        private readonly sync: PlanFieldsSyncService,
        private readonly journal: PlanJournalService,
        private readonly calc: PlanCalcService,
    ) {}

    /** Включены ли планы по дням на портале. */
    enabled(domain: string): Promise<boolean> {
        return this.settings.enabled(domain);
    }

    /**
     * План периода, если планы по дням включены; выключены — null после
     * одного чтения настроек (ни базы, ни Битрикса).
     */
    async calculateIfEnabled(
        domain: string,
        request: PlanPeriodRequest,
    ): Promise<PlanPeriodResult | null> {
        if (!(await this.settings.enabled(domain))) return null;
        return this.calculate(domain, request);
    }

    /** План периода (настройку проверяет вызывающий). */
    async calculate(
        domain: string,
        request: PlanPeriodRequest,
    ): Promise<PlanPeriodResult> {
        if (!request.userIds.length || request.from > request.to) {
            return { from: request.from, to: request.to, users: [] };
        }
        const portalId = await this.portalReady(domain);
        return this.calc.calculate(domain, portalId, request);
    }

    /**
     * Несколько периодов за одну подготовку портала (настройку проверяет
     * вызывающий): первый перенос и журнал — один раз, до всех расчётов.
     * Параллельные `calculate` брали бы замок журнала каждый сам — те, кому
     * он не достался, считали бы без журнала.
     */
    async calculateEach(
        domain: string,
        requests: readonly PlanPeriodRequest[],
    ): Promise<PlanPeriodResult[]> {
        if (!requests.length) return [];
        const portalId = await this.portalReady(domain);
        return Promise.all(
            requests.map(request =>
                this.calc.calculate(domain, portalId, request),
            ),
        );
    }

    /** План периода с исходными данными, без кэша (календарь месяца). */
    async calculateDetailed(
        domain: string,
        request: PlanPeriodRequest,
    ): Promise<PlanPeriodDetailed> {
        const portalId = await this.portalReady(domain);
        return this.calc.calculateDetailed(domain, portalId, request);
    }

    /**
     * id портала после первого переноса полей (если его не было) и
     * применения журнала сохранений старым окном (если есть записи и замок
     * зеркала свободен). Журнал портал не ломает: любой сбой применения —
     * warn и тревога, расчёт идёт без журнала (его применит задача зеркала
     * или следующий запрос), ответ — не 500.
     */
    async portalReady(domain: string): Promise<bigint> {
        const portalId = await this.repository.requirePortalId(domain);
        await this.sync.ensureSynced(domain, portalId);
        try {
            await this.journal.applyPending(domain, portalId);
        } catch (error) {
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} ${domain}: журнал сохранений старым окном не применён — ${messageOf(error)}; ` +
                    'план считается без него, журнал применится позже',
                { telegram: true, domain },
            );
        }
        return portalId;
    }

    /** Местный «сегодня» портала (YYYY-MM-DD). */
    today(domain: string, now: Date = new Date()): string {
        return portalToday(domain, now);
    }
}
