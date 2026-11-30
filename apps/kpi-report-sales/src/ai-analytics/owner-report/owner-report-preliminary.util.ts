import {
    OWNER_REPORT_PERIOD_REFUSALS,
    preliminaryOwnerReportPeriod,
    type OwnerReportPeriodRefusal,
} from '@lib/sales-ai-analytics';
import type { AiOwnerReportDto } from '../dto/ai-owner-report.dto';
import { AI_OWNER_REPORT_ERRORS } from './owner-report.const';

/**
 * Предварительный отчёт (месяц не закончен) на стороне приложения: тексты
 * отказов по периоду и сведения «какой предварительный период доступен
 * сегодня» в ответе ручки.
 */

const REFUSAL_MESSAGES: Readonly<Record<OwnerReportPeriodRefusal, string>> = {
    [OWNER_REPORT_PERIOD_REFUSALS.invalidKey]: AI_OWNER_REPORT_ERRORS.periodKey,
    [OWNER_REPORT_PERIOD_REFUSALS.open]: AI_OWNER_REPORT_ERRORS.periodOpen,
    [OWNER_REPORT_PERIOD_REFUSALS.noCompletedDays]:
        AI_OWNER_REPORT_ERRORS.noCompletedDays,
};

/** Текст 400 по причине отказа. */
export const periodRefusalMessage = (
    reason: OwnerReportPeriodRefusal,
): string => REFUSAL_MESSAGES[reason];

/**
 * Ответ с актуальным `preliminaryPeriod` на сегодня портала. Считается при
 * каждой выдаче, а не хранится в кэше: кэшированный отчёт закрытого месяца
 * живёт 30 суток, а доступный предварительный период меняется каждый день.
 * Запросившему предварительный отчёт не разрешён (`allowed = false`) —
 * периода в ответе нет (null): пункт в списке периодов у него не появляется.
 * Исходный объект не меняется.
 */
export function withPreliminaryPeriod(
    data: AiOwnerReportDto,
    today: string,
    allowed: boolean,
): AiOwnerReportDto {
    return {
        ...data,
        preliminaryPeriod: allowed ? preliminaryOwnerReportPeriod(today) : null,
    };
}
