import { Injectable } from '@nestjs/common';
import { portalToday } from '../../../day-store/lib/day-store-clock.util';
import type { PlanPeriodResult } from '../domain/plan-days.types';
import {
    PlanCalcService,
    type PlanPeriodDetailed,
    type PlanPeriodRequest,
} from './plan-calc.service';
import { PlanDaysRepository } from './plan-days.repository';
import { PlanFieldsSyncService } from './plan-fields-sync.service';
import { PlansByDayReader } from './plans-by-day.reader';

export type {
    PlanPeriodDetailed,
    PlanPeriodRequest,
} from './plan-calc.service';

/**
 * Сервис плана — ОДНА точка входа на всё приложение: отчёт, дайджест и
 * отчёт сотрудника (через ручку периода), календарь месяца, AI-аналитика,
 * отчёт собственнику берут план отсюда, когда на портале включены планы
 * по дням (`report_plans_by_day`).
 *
 * Порядок: настройка (её проверяет вызывающий или `calculateIfEnabled`) →
 * портал → перенос или сверка полей пользователя, если нужны
 * (`PlanFieldsSyncService`) → расчёт (`PlanCalcService`: кэш, нормы, дни,
 * правки, рабочий календарь). Без bitrix-состояния.
 */
@Injectable()
export class PlanPeriodService {
    constructor(
        private readonly settings: PlansByDayReader,
        private readonly repository: PlanDaysRepository,
        private readonly sync: PlanFieldsSyncService,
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

    /** План периода с исходными данными, без кэша (календарь месяца). */
    async calculateDetailed(
        domain: string,
        request: PlanPeriodRequest,
    ): Promise<PlanPeriodDetailed> {
        const portalId = await this.portalReady(domain);
        return this.calc.calculateDetailed(domain, portalId, request);
    }

    /** id портала после переноса или сверки полей (если нужны). */
    async portalReady(domain: string): Promise<bigint> {
        const portalId = await this.repository.requirePortalId(domain);
        await this.sync.ensureSynced(domain, portalId);
        return portalId;
    }

    /** Местный «сегодня» портала (YYYY-MM-DD). */
    today(domain: string, now: Date = new Date()): string {
        return portalToday(domain, now);
    }
}
