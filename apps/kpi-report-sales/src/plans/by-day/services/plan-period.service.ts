import { Injectable } from '@nestjs/common';
import { PortalWorkingHoursService } from '@lib/portal-working-hours';
import { portalToday } from '../../../day-store/lib/day-store-clock.util';
import {
    PLAN_INDICATOR_CODE_LIST,
    type PlanIndicatorCode,
} from '../../constants/plan-indicators.const';
import type { PlanWorkCalendar } from '../domain/plan-calendar.util';
import { calcPlanPeriod } from '../domain/plan-day-calc.util';
import type {
    PlanPeriodData,
    PlanPeriodQuery,
    PlanPeriodResult,
} from '../domain/plan-days.types';
import { PlanDaysCacheService } from './plan-days-cache.service';
import { PlanDaysRepository } from './plan-days.repository';
import { PlanLegacyImportService } from './plan-legacy-import.service';
import { PlansByDayReader } from './plans-by-day.reader';

/** Запрос потребителя: показатели не заданы — весь каталог. */
export type PlanPeriodRequest = Omit<PlanPeriodQuery, 'codes'> & {
    codes?: readonly PlanIndicatorCode[];
};

/** Расчёт вместе с исходными данными (календарь месяца). */
export interface PlanPeriodDetailed {
    result: PlanPeriodResult;
    data: PlanPeriodData;
    calendar: PlanWorkCalendar;
}

/**
 * Сервис расчёта плана — ОДИН на всё приложение: отчёт, дайджест и отчёт
 * сотрудника (через ручку периода), календарь месяца, AI-аналитика, отчёт
 * собственнику и зеркало в поля пользователя берут план отсюда, когда на
 * портале включены планы по дням (`report_plans_by_day`).
 *
 * Порядок: портал → разовый перенос полей (если ещё не было) → кэш
 * (2 минуты, поколение портала) → нормы, дни и правки из базы + график
 * портала (`PortalWorkingHoursService`, кэш на час) → `calcPlanPeriod`.
 * Без bitrix-состояния.
 */
@Injectable()
export class PlanPeriodService {
    constructor(
        private readonly settings: PlansByDayReader,
        private readonly repository: PlanDaysRepository,
        private readonly cache: PlanDaysCacheService,
        private readonly workingHours: PortalWorkingHoursService,
        private readonly legacyImport: PlanLegacyImportService,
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

    /** План периода (настройку проверяет вызывающий); с кэшем. */
    async calculate(
        domain: string,
        request: PlanPeriodRequest,
    ): Promise<PlanPeriodResult> {
        const query = normalizeQuery(request);
        if (isEmptyQuery(query)) return emptyResult(query);
        const portalId = await this.portalReady(domain);
        // Ключ — до чтения базы: расчёт, начатый до правки, ляжет под
        // старое поколение кэша и читаться не будет.
        const key = await this.cache.keyFor(domain, cacheRequestOf(query));
        const cached = await this.cache.get<PlanPeriodResult>(key);
        if (cached) return cached;
        const { result } = await this.compute(domain, portalId, query);
        await this.cache.set(key, result);
        return result;
    }

    /** План периода с исходными данными, без кэша (календарь месяца). */
    async calculateDetailed(
        domain: string,
        request: PlanPeriodRequest,
    ): Promise<PlanPeriodDetailed> {
        const query = normalizeQuery(request);
        const portalId = await this.portalReady(domain);
        return this.compute(domain, portalId, query);
    }

    /** Местный «сегодня» портала (YYYY-MM-DD). */
    today(domain: string, now: Date = new Date()): string {
        return portalToday(domain, now);
    }

    private async portalReady(domain: string): Promise<bigint> {
        const portalId = await this.repository.requirePortalId(domain);
        await this.legacyImport.ensureImported(domain, portalId);
        return portalId;
    }

    private async compute(
        domain: string,
        portalId: bigint,
        query: PlanPeriodQuery,
    ): Promise<PlanPeriodDetailed> {
        if (isEmptyQuery(query)) {
            const { hours } = await this.workingHours.resolve(domain);
            return {
                result: emptyResult(query),
                data: { norms: [], days: [], overrides: [] },
                calendar: hours,
            };
        }
        const [data, { hours }] = await Promise.all([
            this.repository.loadPeriod(portalId, query),
            this.workingHours.resolve(domain),
        ]);
        return {
            result: calcPlanPeriod({ ...query, data, calendar: hours }),
            data,
            calendar: hours,
        };
    }
}

function normalizeQuery(request: PlanPeriodRequest): PlanPeriodQuery {
    return {
        ...request,
        userIds: [...new Set(request.userIds)].sort((a, b) => a - b),
        codes: [...new Set(request.codes ?? PLAN_INDICATOR_CODE_LIST)],
    };
}

const isEmptyQuery = (query: PlanPeriodQuery): boolean =>
    !query.userIds.length || !query.codes.length || query.from > query.to;

const emptyResult = (query: PlanPeriodQuery): PlanPeriodResult => ({
    from: query.from,
    to: query.to,
    users: [],
});

const cacheRequestOf = (query: PlanPeriodQuery): string =>
    JSON.stringify({
        users: query.userIds,
        codes: [...query.codes].sort(),
        from: query.from,
        to: query.to,
        byDay: query.byDay === true,
    });
