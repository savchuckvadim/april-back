// libs/queue/src/dispatch/queue-dispatcher.service.ts
import { Job, JobOptions, Queue } from 'bull';
import { InjectQueue } from '@nestjs/bull';
import { Injectable, Logger } from '@nestjs/common';
import { QueueNames } from '../constants/queue-names.enum';
import { TranscribeJobHandlerId } from '../constants/transcribe-job-handler-id.enum';
import { JobNames } from '../constants/job-names.enum';

@Injectable()
export class QueueDispatcherService {
    private readonly logger = new Logger(QueueDispatcherService.name);

    constructor(
        @InjectQueue(QueueNames.EVENT) private readonly eventQueue: Queue,
        @InjectQueue(QueueNames.DOCUMENT) private readonly documentQueue: Queue,
        @InjectQueue(QueueNames.MAIL) private readonly mailQueue: Queue,
        @InjectQueue(QueueNames.SALES_KPI_REPORT)
        private readonly salesKpiReportQueue: Queue,
        @InjectQueue(QueueNames.TRANSCRIBE_AUDIO)
        private readonly transcribeAudioQueue: Queue,
        @InjectQueue(QueueNames.SERVICE_DEALS_SCHEDULE)
        private readonly serviceDealsScheduleQueue: Queue,
        @InjectQueue(QueueNames.SERVICE_DEALS)
        private readonly serviceDealsQueue: Queue,
        @InjectQueue(QueueNames.SERVICE_DEALS_ORDER)
        private readonly serviceDealsOrderQueue: Queue,
        @InjectQueue(QueueNames.ORK_KPI_REPORT)
        private readonly orkKpiReportQueue: Queue,
        @InjectQueue(QueueNames.OFFER_WORD_EPHEMERAL_PDF)
        private readonly offerWordEphemeralPdfQueue: Queue,
        @InjectQueue(QueueNames.ZAKUPKI_OFFER)
        private readonly zakupkiOfferQueue: Queue,
        @InjectQueue(QueueNames.KONSTRUCTOR_DEAL_SEND)
        private readonly konstructorDealSendQueue: Queue,
        @InjectQueue(QueueNames.KONSTRUCTOR_OFFER_GENERATE)
        private readonly konstructorOfferGenerateQueue: Queue,
        @InjectQueue(QueueNames.KONSTRUCTOR_OFFER_GENERATE_MULTI)
        private readonly konstructorOfferGenerateMultiQueue: Queue,
        @InjectQueue(QueueNames.SERVICE_GENERATE_ACTS)
        private readonly serviceGenerateActsQueue: Queue,
        @InjectQueue(QueueNames.SERVICE_CALL_EVENT)
        private readonly serviceCallEventQueue: Queue,
        @InjectQueue(QueueNames.SERVICE_ORK_TASKS)
        private readonly serviceOrkTasksQueue: Queue,
        @InjectQueue(QueueNames.ONEC_PAYMENTS)
        private readonly onecPaymentsQueue: Queue,

        // event-sales-app
        @InjectQueue(QueueNames.EVENT_SALES_COLD_CALL)
        private readonly eventSalesColdCallQueue: Queue,

        @InjectQueue(QueueNames.EVENT_SALES_COLD_CALL_V2)
        private readonly eventSalesColdCallV2Queue: Queue,

        @InjectQueue(QueueNames.EVENT_SALES_FLOW)
        private readonly eventSalesFlowQueue: Queue,

        @InjectQueue(QueueNames.EVENT_SALES_HOOK_OPS)
        private readonly eventSalesHookOpsQueue: Queue,

        @InjectQueue(QueueNames.EVENT_SALES_DEAL_AUDIT_RUN)
        private readonly eventSalesDealAuditRunQueue: Queue,

        @InjectQueue(QueueNames.EVENT_SALES_DOCUMENT_FLOW)
        private readonly eventSalesDocumentFlowQueue: Queue,

        @InjectQueue(QueueNames.EVENT_SALES_DEAL_MOVEMENT_RUN)
        private readonly eventSalesDealMovementRunQueue: Queue,

        @InjectQueue(QueueNames.EVENT_SALES_PERIOD_DIGEST_RUN)
        private readonly eventSalesPeriodDigestRunQueue: Queue,

        @InjectQueue(QueueNames.EVENT_SALES_REPORT_KPI_RESEND)
        private readonly eventSalesReportKpiResendQueue: Queue,

        //очепедь для ожидания данных в тишине
        @InjectQueue(QueueNames.EVENT_SILENT)
        private readonly eventSilentQueue: Queue,

        @InjectQueue(QueueNames.CALL_ANALYSIS)
        private readonly callAnalysisQueue: Queue,

        @InjectQueue(QueueNames.CALL_REPORT)
        private readonly callReportQueue: Queue,

        @InjectQueue(QueueNames.MARKETPLACE_PROVISION)
        private readonly marketplaceProvisionQueue: Queue,

        @InjectQueue(QueueNames.SKAP_IMPORT)
        private readonly skapImportQueue: Queue,

        @InjectQueue(QueueNames.SERVICE_SIGNALS)
        private readonly serviceSignalsQueue: Queue,

        @InjectQueue(QueueNames.EVENT_SALES_ZPR_FLOW)
        private readonly eventSalesZprFlowQueue: Queue,

        @InjectQueue(QueueNames.EVENT_SALES_PRESENTATION_FLOW)
        private readonly eventSalesPresentationFlowQueue: Queue,

        @InjectQueue(QueueNames.AI_ANALYTICS_ADMIN)
        private readonly aiAnalyticsAdminQueue: Queue,

        @InjectQueue(QueueNames.KPI_DATA_IMPORT)
        private readonly kpiDataImportQueue: Queue,

        @InjectQueue(QueueNames.KPI_DAY_STORE)
        private readonly kpiDayStoreQueue: Queue,

        @InjectQueue(QueueNames.KPI_TASK_STORE)
        private readonly kpiTaskStoreQueue: Queue,

        @InjectQueue(QueueNames.KPI_GOOGLE_SHEET)
        private readonly kpiGoogleSheetQueue: Queue,
    ) {
        this.logger.log('QueueDispatcherService initialized');
    }

    async dispatch<T>(
        queueName: QueueNames,
        jobName: TranscribeJobHandlerId | JobNames,
        data: any,
        jobId?: string,
        opts?: Omit<JobOptions, 'jobId'>,
    ): Promise<Job<T>> {
        const queue = this.getQueue(queueName);
        this.logger.log(`Dispatching job ${jobName} to queue ${queueName}`);
        // this.logger.log(`Job data: ${JSON.stringify(data)}`);
        const options: JobOptions | undefined =
            jobId || opts
                ? { ...opts, ...(jobId ? { jobId } : {}) }
                : undefined;
        const job = options
            ? await queue.add(jobName, data, options)
            : await queue.add(jobName, data);

        return job;
    }

    getQueue(name: QueueNames): Queue {
        this.logger.debug(`Getting queue: ${name}`);
        switch (name) {
            case QueueNames.EVENT:
                return this.eventQueue;
            case QueueNames.DOCUMENT:
                return this.documentQueue;
            case QueueNames.MAIL:
                return this.mailQueue;
            case QueueNames.SALES_KPI_REPORT:
                return this.salesKpiReportQueue;
            case QueueNames.TRANSCRIBE_AUDIO:
                return this.transcribeAudioQueue;
            case QueueNames.SERVICE_DEALS_SCHEDULE:
                return this.serviceDealsScheduleQueue;
            case QueueNames.SERVICE_DEALS:
                return this.serviceDealsQueue;
            case QueueNames.SERVICE_DEALS_ORDER:
                return this.serviceDealsOrderQueue;
            case QueueNames.SERVICE_GENERATE_ACTS:
                return this.serviceGenerateActsQueue;
            case QueueNames.SERVICE_CALL_EVENT:
                return this.serviceCallEventQueue;
            case QueueNames.SERVICE_ORK_TASKS:
                return this.serviceOrkTasksQueue;
            case QueueNames.ONEC_PAYMENTS:
                return this.onecPaymentsQueue;
            case QueueNames.ORK_KPI_REPORT:
                return this.orkKpiReportQueue;
            case QueueNames.OFFER_WORD_EPHEMERAL_PDF:
                return this.offerWordEphemeralPdfQueue;
            case QueueNames.ZAKUPKI_OFFER:
                return this.zakupkiOfferQueue;
            case QueueNames.KONSTRUCTOR_DEAL_SEND:
                return this.konstructorDealSendQueue;
            case QueueNames.KONSTRUCTOR_OFFER_GENERATE:
                return this.konstructorOfferGenerateQueue;
            case QueueNames.KONSTRUCTOR_OFFER_GENERATE_MULTI:
                return this.konstructorOfferGenerateMultiQueue;

            case QueueNames.EVENT_SALES_COLD_CALL:
                return this.eventSalesColdCallQueue;

            case QueueNames.EVENT_SALES_COLD_CALL_V2:
                return this.eventSalesColdCallV2Queue;

            case QueueNames.EVENT_SALES_FLOW:
                return this.eventSalesFlowQueue;

            case QueueNames.EVENT_SALES_HOOK_OPS:
                return this.eventSalesHookOpsQueue;

            case QueueNames.EVENT_SALES_DEAL_AUDIT_RUN:
                return this.eventSalesDealAuditRunQueue;

            case QueueNames.EVENT_SALES_DOCUMENT_FLOW:
                return this.eventSalesDocumentFlowQueue;

            case QueueNames.EVENT_SALES_DEAL_MOVEMENT_RUN:
                return this.eventSalesDealMovementRunQueue;

            case QueueNames.EVENT_SALES_PERIOD_DIGEST_RUN:
                return this.eventSalesPeriodDigestRunQueue;

            case QueueNames.EVENT_SALES_REPORT_KPI_RESEND:
                return this.eventSalesReportKpiResendQueue;

            case QueueNames.EVENT_SILENT:
                return this.eventSilentQueue;

            case QueueNames.CALL_ANALYSIS:
                return this.callAnalysisQueue;

            case QueueNames.CALL_REPORT:
                return this.callReportQueue;

            case QueueNames.MARKETPLACE_PROVISION:
                return this.marketplaceProvisionQueue;

            case QueueNames.SKAP_IMPORT:
                return this.skapImportQueue;

            case QueueNames.SERVICE_SIGNALS:
                return this.serviceSignalsQueue;

            case QueueNames.EVENT_SALES_ZPR_FLOW:
                return this.eventSalesZprFlowQueue;

            case QueueNames.EVENT_SALES_PRESENTATION_FLOW:
                return this.eventSalesPresentationFlowQueue;

            case QueueNames.AI_ANALYTICS_ADMIN:
                return this.aiAnalyticsAdminQueue;

            case QueueNames.KPI_DATA_IMPORT:
                return this.kpiDataImportQueue;

            case QueueNames.KPI_DAY_STORE:
                return this.kpiDayStoreQueue;

            case QueueNames.KPI_TASK_STORE:
                return this.kpiTaskStoreQueue;

            case QueueNames.KPI_GOOGLE_SHEET:
                return this.kpiGoogleSheetQueue;

            default: {
                const error = `Unknown queue name: ${name}`;
                this.logger.error(error);
                throw new Error(error);
            }
        }
    }

    async getJob(queueName: QueueNames, id: string): Promise<Job | null> {
        const queue = this.getQueue(queueName);
        return await queue.getJob(id);
    }
}
