import { Injectable, Logger } from '@nestjs/common';
import { PlanPeriodService } from '../../plans/by-day/services/plan-period.service';
import type { PlanPeriodDto } from '../../plans/by-day/dto/plan-period.dto';

/** Поле планов ответа отчёта: есть — только при планах по дням. */
export interface ReportPlansField {
    plans?: PlanPeriodDto;
}

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/**
 * Готовые планы периода для ответа KPI-отчёта (поле `plans`): при
 * включённых планах по дням (`report_plans_by_day`) фронт показывает
 * колонки планов и «план · %» из этих чисел, а не считает план сам. Планы
 * НЕ лежат в кэше результата отчёта (закрытый период живёт там 180 дней,
 * а норму или день могут поправить задним числом) — считаются при каждом
 * ответе сервисом планов (у него свой кэш на 2 минуты со сбросом при
 * правке).
 *
 * Вызывается, только когда настройка уже прочитана и включена (флаг в
 * задаче воркера, чтение вида отчёта в контроллере) — при выключенной
 * лишних запросов нет. Сбой расчёта отчёт не роняет: warn и ответ без
 * поля.
 */
@Injectable()
export class ReportPlansAttacher {
    private readonly logger = new Logger(ReportPlansAttacher.name);

    constructor(private readonly periods: PlanPeriodService) {}

    async attach(
        domain: string,
        userIds: readonly (string | number)[],
        from: string,
        to: string,
    ): Promise<ReportPlansField> {
        try {
            const plans = await this.periods.calculate(domain, {
                userIds: userIds
                    .map(Number)
                    .filter(id => Number.isInteger(id) && id > 0),
                from,
                to,
            });
            return { plans };
        } catch (error) {
            this.logger.warn(
                `[${domain}] планы по дням для отчёта ${from}..${to} не посчитаны — ответ без планов: ${messageOf(error)}`,
            );
            return {};
        }
    }
}
