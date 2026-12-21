import { Injectable } from '@nestjs/common';
import { daysInRange } from '@lib/kpi-day-store';
import {
    PLAN_INDICATOR_CODE_LIST,
    type PlanIndicatorCode,
} from '../../constants/plan-indicators.const';
import { PLAN_CACHE_MAX_CELLS } from '../constants/plan-days.const';
import type { PlanWorkCalendar } from '../domain/plan-calendar.util';
import { calcPlanPeriod } from '../domain/plan-day-calc.util';
import type {
    PlanPeriodData,
    PlanPeriodQuery,
    PlanPeriodResult,
} from '../domain/plan-days.types';
import { PlanDaysCacheService } from './plan-days-cache.service';
import { PlanDaysRepository } from './plan-days.repository';
import {
    PlanWorkCalendarService,
    type PlanCalendarOptions,
} from './plan-work-calendar.service';

/** Запрос расчёта: показатели не заданы — весь каталог. */
export type PlanPeriodRequest = Omit<PlanPeriodQuery, 'codes'> & {
    codes?: readonly PlanIndicatorCode[];
    /**
     * Только по нормам: без долей дня и правок на дату — план, который
     * зеркало пишет в поля пользователя.
     */
    normsOnly?: boolean;
};

/** Расчёт вместе с исходными данными (календарь месяца). */
export interface PlanPeriodDetailed {
    result: PlanPeriodResult;
    data: PlanPeriodData;
    calendar: PlanWorkCalendar;
}

const NO_DATA: PlanPeriodData = { norms: [], days: [], overrides: [] };

/** Сотрудники и показатели без повторов, сотрудники по возрастанию. */
export function normalizePlanRequest(
    request: PlanPeriodRequest,
): PlanPeriodQuery & { normsOnly: boolean } {
    return {
        userIds: [...new Set(request.userIds)].sort((a, b) => a - b),
        codes: [...new Set(request.codes ?? PLAN_INDICATOR_CODE_LIST)],
        from: request.from,
        to: request.to,
        byDay: request.byDay === true,
        normsOnly: request.normsOnly === true,
    };
}

/** Ячеек «сотрудник × день × показатель» в ответе. */
export const planResultCells = (
    query: Pick<PlanPeriodQuery, 'userIds' | 'codes' | 'from' | 'to'>,
): number =>
    query.userIds.length *
    query.codes.length *
    daysInRange(query.from, query.to);

const isEmptyQuery = (query: PlanPeriodQuery): boolean =>
    !query.userIds.length || !query.codes.length || query.from > query.to;

/**
 * Расчёт плана из базы без проверки настройки, переноса полей и журнала
 * (это делают `PlanPeriodService` и зеркало): кэш 2 минуты на
 * поколение портала → нормы, дни и правки + рабочий календарь →
 * `calcPlanPeriod`. Ответ с разбивкой по дням больше 20 тыс. ячеек не
 * кэшируется. Без bitrix-состояния.
 */
@Injectable()
export class PlanCalcService {
    constructor(
        private readonly repository: PlanDaysRepository,
        private readonly cache: PlanDaysCacheService,
        private readonly calendars: PlanWorkCalendarService,
    ) {}

    async calculate(
        domain: string,
        portalId: bigint,
        request: PlanPeriodRequest,
    ): Promise<PlanPeriodResult> {
        const query = normalizePlanRequest(request);
        if (isEmptyQuery(query)) return emptyResult(query);
        const cacheable =
            !query.byDay || planResultCells(query) <= PLAN_CACHE_MAX_CELLS;
        // Ключ — до чтения базы: расчёт, начатый до правки, ляжет под
        // старое поколение кэша и читаться не будет.
        const key = cacheable
            ? await this.cache.keyFor(domain, JSON.stringify(query))
            : null;
        const cached = await this.cache.get<PlanPeriodResult>(key);
        if (cached) return cached;
        const { result } = await this.compute(domain, portalId, query);
        await this.cache.set(key, result);
        return result;
    }

    /** С исходными данными, без кэша (календарь месяца). */
    async calculateDetailed(
        domain: string,
        portalId: bigint,
        request: PlanPeriodRequest,
    ): Promise<PlanPeriodDetailed> {
        return this.compute(domain, portalId, normalizePlanRequest(request));
    }

    /**
     * Для зеркала в поля: без кэша и со строгим календарём — запасной
     * график портала или календарь РФ без переносов дают
     * `PlanCalendarUnavailableError` (повтор задачи), а не числа.
     */
    async calculateStrict(
        domain: string,
        portalId: bigint,
        request: PlanPeriodRequest,
    ): Promise<PlanPeriodResult> {
        const { result } = await this.compute(
            domain,
            portalId,
            normalizePlanRequest(request),
            { strict: true },
        );
        return result;
    }

    private async compute(
        domain: string,
        portalId: bigint,
        query: PlanPeriodQuery & { normsOnly: boolean },
        options: PlanCalendarOptions = {},
    ): Promise<PlanPeriodDetailed> {
        const calendarPromise = this.calendars.resolve(
            domain,
            query.from,
            query.to,
            options,
        );
        if (isEmptyQuery(query)) {
            return {
                result: emptyResult(query),
                data: NO_DATA,
                calendar: await calendarPromise,
            };
        }
        const [loaded, calendar] = await Promise.all([
            this.repository.loadPeriod(portalId, query),
            calendarPromise,
        ]);
        const data = query.normsOnly
            ? { norms: loaded.norms, days: [], overrides: [] }
            : loaded;
        return {
            result: calcPlanPeriod({ ...query, data, calendar }),
            data,
            calendar,
        };
    }
}

const emptyResult = (query: PlanPeriodQuery): PlanPeriodResult => ({
    from: query.from,
    to: query.to,
    users: [],
});
