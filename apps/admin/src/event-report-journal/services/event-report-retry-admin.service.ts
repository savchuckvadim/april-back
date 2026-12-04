import {
    ConflictException,
    Injectable,
    Logger,
    NotFoundException,
} from '@nestjs/common';
import {
    EVENT_REPORT_RETRY_SOURCE,
    EventFlowEnqueueService,
    EventFlowOperationDto,
    EventFlowStatusService,
    EventReportJournalStore,
} from '@lib/event-report-flow';
import {
    REPORT_ACTIVITY,
    reportActivityOf,
} from '../lib/event-report-journal-row';
import { EVENT_REPORT_JOURNAL_MESSAGE } from '../lib/event-report-journal.messages';

/**
 * «Повторить» упавший отчёт из админки — та же постановка, что у кнопки
 * во фрейме (EventFlowEnqueueService): тот же operationId, заново занять
 * дело, новый id джоба, статус `queued`, строка повтора в журнале (кто,
 * когда). Отличие одно — откуда известно, что отчёт упал: статус операции
 * живёт час, поэтому после него решает журнал (3 дня).
 */
@Injectable()
export class EventReportRetryAdminService {
    private readonly logger = new Logger(EventReportRetryAdminService.name);

    constructor(
        private readonly journal: EventReportJournalStore,
        private readonly status: EventFlowStatusService,
        private readonly enqueue: EventFlowEnqueueService,
    ) {}

    async retry(
        domain: string,
        operationId: string,
        by: string | null,
    ): Promise<EventFlowOperationDto> {
        const entry = await this.journal.read(domain, operationId);
        if (!entry) {
            throw new NotFoundException(EVENT_REPORT_JOURNAL_MESSAGE.notFound);
        }
        const live = await this.status.get(domain, operationId);
        const activity = reportActivityOf(entry, live);
        if (activity === REPORT_ACTIVITY.active) {
            throw new ConflictException(EVENT_REPORT_JOURNAL_MESSAGE.active);
        }
        if (activity === REPORT_ACTIVITY.done) {
            throw new ConflictException(EVENT_REPORT_JOURNAL_MESSAGE.done);
        }

        this.logger.warn(
            `админка: повтор отчёта ${operationId} (${domain}) — ${by ?? 'без логина'}, ` +
                `сбой ${entry.lastFailure?.at ?? '—'} (${entry.lastFailure?.journal ?? 'без текста'})`,
        );
        try {
            return await this.enqueue.enqueue({
                domain,
                operationId,
                dto: entry.dto,
                subject: entry.lockSubject,
                // Время провала даёт джобу повтора свой id (см. eventFlowJobId).
                previousFailure: live ?? {
                    finishedAt: entry.lastFailure?.at ?? entry.outcome.at,
                },
                journal: entry,
                retry: {
                    at: new Date().toISOString(),
                    source: EVENT_REPORT_RETRY_SOURCE.admin,
                    by,
                },
            });
        } catch (error) {
            if (error instanceof ConflictException) {
                throw new ConflictException(
                    `${EVENT_REPORT_JOURNAL_MESSAGE.subjectBusy} ${error.message}`,
                );
            }
            throw error;
        }
    }
}
