import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import { isBxCalendarUnavailable } from '@lib/bitrix/domain/calendar/consts/bx-calendar.const';
import {
    fallbackWorkingHours,
    PortalWorkingHoursService,
    toPortalWorkingHours,
    type PortalWorkingHours,
} from '@lib/portal-working-hours';
import {
    RuWorkCalendarService,
    type RuWorkCalendarYear,
} from '@lib/ru-work-calendar';
import { PLAN_DAYS_LOG_TAG } from '../constants/plan-days.const';
import {
    planCalendarYears,
    planPeriodYears,
    planYearHolidays,
    type PlanWorkCalendar,
} from '../domain/plan-calendar.util';

/** Как читать календарь. */
export interface PlanCalendarOptions {
    /**
     * Строго (зеркало в поля): календарь РФ за годы самого периода — только
     * живой (запасной из кэша не в счёт, источники перечитываются), график
     * портала — только настоящий, кроме постоянного отсутствия (нет scope
     * `calendar` или модуля) — тогда график по умолчанию, как у отчёта.
     * Иначе — `PlanCalendarUnavailableError` (задача отложится).
     */
    strict?: boolean;
}

/**
 * Календарь для строгого расчёта временно недоступен (календарь РФ только
 * запасной или график портала не прочитался) — запасных значений в поля
 * нет, задача зеркала откладывается.
 */
export class PlanCalendarUnavailableError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'PlanCalendarUnavailableError';
    }
}

/** Предупреждение «график по умолчанию навсегда» — не чаще раза в час. */
const PERMANENT_FALLBACK_WARN_MS = 60 * 60 * 1000;

/**
 * Рабочий календарь планов: график портала (`calendar.settings.get`, кэш
 * на час, без доступа — пн–пт и праздники РФ; праздники «01.01» и «1.1»
 * для планов — один день, в графике кронов как на проде) плюс переносы
 * рабочих дней РФ (`@lib/ru-work-calendar`, как у AI-аналитики: кэш Redis,
 * без источника — праздники ТК РФ без переносов). Годы календаря РФ — те,
 * что задевает период (неделя — на 6 дней за края).
 *
 * Строгий режим (зеркало в поля): живой календарь РФ обязателен только за
 * годы самого периода (запасной из кэша — перечитать источники в обход
 * кэша); дни недели за краем берутся как есть. Запасной график портала в
 * кэше — читается заново из Битрикса (удалось — кэш кронов сбрасывается);
 * постоянный отказ (нет scope `calendar` или модуля) — график по умолчанию,
 * тот же, что видит отчёт, и одна строка warn; временный сбой или календарь
 * РФ всё ещё запасной — `PlanCalendarUnavailableError`. Без bitrix-состояния.
 */
@Injectable()
export class PlanWorkCalendarService {
    private readonly logger = new Logger(PlanWorkCalendarService.name);
    private readonly permanentWarnedAt = new Map<string, number>();

    constructor(
        private readonly workingHours: PortalWorkingHoursService,
        private readonly ruCalendar: RuWorkCalendarService,
        private readonly pbx: PBXService,
    ) {}

    async resolve(
        domain: string,
        from: string,
        to: string,
        options: PlanCalendarOptions = {},
    ): Promise<PlanWorkCalendar> {
        const strict = options.strict === true;
        const [hours, years] = await Promise.all([
            this.hoursOf(domain, strict),
            strict
                ? this.strictYears(domain, from, to)
                : this.ruCalendar.years(planCalendarYears(from, to)),
        ]);
        return {
            weekHolidays: hours.weekHolidays,
            yearHolidays: planYearHolidays(hours.yearHolidays),
            extraHolidays: new Set(years.flatMap(year => year.holidays)),
            extraWorkdays: new Set(years.flatMap(year => year.workingWeekends)),
        };
    }

    /**
     * Строго: годы периода — в обход запасного кэша и только живые; годы
     * дней недели за краем — как есть.
     */
    private async strictYears(
        domain: string,
        from: string,
        to: string,
    ): Promise<RuWorkCalendarYear[]> {
        const own = planPeriodYears(from, to);
        const spill = planCalendarYears(from, to).filter(
            year => !own.includes(year),
        );
        const [ownYears, spillYears] = await Promise.all([
            this.ruCalendar.years(own, { refreshFallback: true }),
            this.ruCalendar.years(spill),
        ]);
        const fallback = ownYears
            .filter(year => year.source !== 'live')
            .map(year => year.year);
        if (fallback.length) {
            throw new PlanCalendarUnavailableError(
                `${domain}: производственный календарь РФ ${fallback.join(', ')} ` +
                    'недоступен (только список ТК РФ без переносов) — план в поля не пишется',
            );
        }
        return [...ownYears, ...spillYears];
    }

    /** График портала; строго — настоящий или постоянный по умолчанию. */
    private async hoursOf(
        domain: string,
        strict: boolean,
    ): Promise<PortalWorkingHours> {
        const { hours } = await this.workingHours.resolve(domain);
        if (!strict || hours.source === 'portal') return hours;
        const { bitrix } = await this.pbx.init(domain);
        const result = await bitrix.calendar.settingsGetSafe();
        if (result.ok) {
            this.workingHours.invalidate(domain);
            return toPortalWorkingHours(result.settings);
        }
        if (isBxCalendarUnavailable(result.reason)) {
            this.warnPermanent(domain, result.reason);
            return fallbackWorkingHours();
        }
        throw new PlanCalendarUnavailableError(
            `${domain}: календарь портала не прочитан (calendar.settings.get: ` +
                `${result.reason}) — план в поля не пишется`,
        );
    }

    /** Постоянный отказ календаря портала: одна строка в час на портал. */
    private warnPermanent(domain: string, reason: string): void {
        const last = this.permanentWarnedAt.get(domain) ?? 0;
        if (Date.now() - last < PERMANENT_FALLBACK_WARN_MS) return;
        this.permanentWarnedAt.set(domain, Date.now());
        this.logger.warn(
            `${PLAN_DAYS_LOG_TAG} ${domain}: календаря портала нет (calendar.settings.get: ${reason}) — ` +
                'зеркало планов в поля считает по графику по умолчанию, как отчёт (пн–пт, праздники РФ)',
        );
    }
}
