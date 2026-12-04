import {
    BadRequestException,
    ConflictException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import { JobNames, QueueDispatcherService, QueueNames } from '@lib/queue';
import {
    EventFlowStatusService,
    EventReportJournalStore,
    KPI_RESEND_MODE,
    KPI_RESEND_STATUS,
    KpiResendJobData,
    KpiResendMode,
    KpiResendState,
    KpiResendStore,
    kpiResendJobId,
} from '@lib/event-report-flow';
import {
    REPORT_ACTIVITY,
    reportActivityOf,
} from '../lib/event-report-journal-row';
import { EVENT_REPORT_JOURNAL_MESSAGE } from '../lib/event-report-journal.messages';

/** Ручная операция: без повторов, следов в очереди не оставляет. */
const KPI_RESEND_JOB_OPTIONS = {
    attempts: 1,
    removeOnComplete: true,
    removeOnFail: true,
    timeout: 10 * 60 * 1000,
} as const;

export interface KpiResendStartInput {
    domain: string;
    operationId: string;
    mode: KpiResendMode;
    /** Запись — только с явным подтверждением. */
    confirm?: boolean;
    requestedBy: string | null;
}

/**
 * «Дослать KPI» — сторона админки: проверяет отчёт и подтверждение, ставит
 * задание воркеру event-sales (там сборщик строк и Битрикс) и отдаёт
 * состояние на опросе. В Битрикс сама не пишет.
 */
@Injectable()
export class EventReportKpiResendAdminService {
    constructor(
        private readonly journal: EventReportJournalStore,
        private readonly status: EventFlowStatusService,
        private readonly states: KpiResendStore,
        private readonly queue: QueueDispatcherService,
    ) {}

    async start(input: KpiResendStartInput): Promise<KpiResendState> {
        const { domain, operationId, mode } = input;
        if (mode === KPI_RESEND_MODE.write && input.confirm !== true) {
            throw new BadRequestException(
                EVENT_REPORT_JOURNAL_MESSAGE.kpiConfirm,
            );
        }
        const entry = await this.journal.read(domain, operationId);
        if (!entry) {
            throw new NotFoundException(EVENT_REPORT_JOURNAL_MESSAGE.notFound);
        }
        const live = await this.status.get(domain, operationId);
        if (reportActivityOf(entry, live) === REPORT_ACTIVITY.active) {
            // Отчёт пишет свои строки KPI прямо сейчас — досылка задвоила бы их.
            throw new ConflictException(EVENT_REPORT_JOURNAL_MESSAGE.kpiActive);
        }
        // Второе нажатие, пока первый запуск ждёт или идёт, — его состояние.
        const current = await this.states.read(domain, operationId, mode);
        if (
            current?.status === KPI_RESEND_STATUS.queued ||
            current?.status === KPI_RESEND_STATUS.running
        ) {
            return current;
        }

        const state = await this.states.write({
            domain,
            operationId,
            mode,
            status: KPI_RESEND_STATUS.queued,
            requestedBy: input.requestedBy,
            updatedAt: new Date().toISOString(),
            error: null,
            errorDetail: null,
            result: null,
        });
        const data: KpiResendJobData = {
            domain,
            operationId,
            mode,
            requestedBy: input.requestedBy,
        };
        await this.queue.dispatch(
            QueueNames.EVENT_SALES_REPORT_KPI_RESEND,
            JobNames.EVENT_SALES_REPORT_KPI_RESEND,
            data,
            kpiResendJobId(domain, operationId, mode),
            KPI_RESEND_JOB_OPTIONS,
        );
        return state;
    }

    async state(
        domain: string,
        operationId: string,
        mode: KpiResendMode,
    ): Promise<KpiResendState> {
        const state = await this.states.read(domain, operationId, mode);
        if (!state) {
            throw new NotFoundException(
                EVENT_REPORT_JOURNAL_MESSAGE.kpiNotFound,
            );
        }
        return state;
    }
}
