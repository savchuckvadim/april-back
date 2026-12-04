import {
    EVENT_FLOW_STATUS_TTL_SECONDS,
    EVENT_REPORT_FAILURE_STAGE_LABEL,
    EnumEventFlowStatus,
    type EventFlowOperationDto,
    type EventReportJournalEntry,
} from '@lib/event-report-flow';
import type { EventReportJournalRowDto } from '../dto/event-report-journal.dto';

/** Этап без кода: отчёт упал не на записи в Битрикс. */
const NO_STAGE_LABEL =
    'Сбой не на записи в Битрикс — очередь или данные отчёта';

/** Строка списка «Отчёты с ошибкой» из записи журнала. */
export const toJournalRow = (
    entry: EventReportJournalEntry,
): EventReportJournalRowDto => {
    const failure = entry.lastFailure;
    const lastRetry = entry.retries[entry.retries.length - 1] ?? null;
    return {
        failedAt: failure?.at ?? entry.outcome.at,
        receivedAt: entry.receivedAt,
        domain: entry.domain,
        operationId: entry.operationId,
        sender: entry.sender,
        client: entry.client,
        stage: failure?.stage ?? null,
        stageLabel: failure?.stage
            ? EVENT_REPORT_FAILURE_STAGE_LABEL[failure.stage]
            : NO_STAGE_LABEL,
        error: failure?.screen ?? '',
        errorDetail: failure?.journal ?? '',
        status: entry.outcome.status,
        retries: entry.retries.length,
        lastRetry,
        lastRetryOutcome: lastRetry ? entry.outcome.status : null,
    };
};

/** Где сейчас отчёт — для «Повторить» и «Дослать KPI». */
export const REPORT_ACTIVITY = {
    /** В очереди или выполняется. */
    active: 'active',
    done: 'done',
    failed: 'failed',
} as const;

export type ReportActivity =
    (typeof REPORT_ACTIVITY)[keyof typeof REPORT_ACTIVITY];

/**
 * Живой статус операции (час) точнее журнала (3 дня). Статуса уже нет, а
 * журнал дольше часа держит «в очереди / выполняется» — попытка зависла
 * (выкладка оборвала воркер, статус истёк): её можно повторить.
 */
export const reportActivityOf = (
    entry: EventReportJournalEntry,
    live: EventFlowOperationDto | null,
    now: Date = new Date(),
): ReportActivity => {
    const status = live?.status ?? entry.outcome.status;
    if (status === EnumEventFlowStatus.FAILED) return REPORT_ACTIVITY.failed;
    if (status === EnumEventFlowStatus.DONE) return REPORT_ACTIVITY.done;
    const since = now.getTime() - Date.parse(entry.outcome.at);
    return !live && since > EVENT_FLOW_STATUS_TTL_SECONDS * 1000
        ? REPORT_ACTIVITY.failed
        : REPORT_ACTIVITY.active;
};
