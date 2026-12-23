import { Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { QueueNames } from '@/modules/queue';
import {
    KPI_SHEET_JOB_KIND,
    KPI_SHEET_JOB_NAME,
    KPI_SHEET_LOG_TAG,
    type KpiSheetOverdueSnapshotJob,
    type KpiSheetQueueJob,
} from '@lib/kpi-sheet';
import { KpiSheetOverdueService } from '../services/kpi-sheet-overdue.service';
import { KpiSheetWriteService } from '../services/kpi-sheet-write.service';
import { KPI_WORK } from '../../shared/constants/kpi-work.const';
import { KpiCallSource } from '../../shared/lib/kpi-call-source.decorator';

/**
 * Воркер очереди записи в Google-таблицы (`QueueNames.KPI_GOOGLE_SHEET`,
 * только kpi-report-sales): ОДИН обработчик — одна задача за раз на
 * инстанс (к Google и Битриксу по одному, порталы по очереди). Виды:
 * запись дней на лист и снимок «Просрочено на конец дня». Сбой записи —
 * в журнал с тревогой (портал занят — запись откладывается сама); сбой
 * снимка — повтор Bull (3 попытки), затем догоняющий снимок по расписанию.
 */
@Processor(QueueNames.KPI_GOOGLE_SHEET)
export class KpiSheetQueueProcessor {
    private readonly logger = new Logger(KpiSheetQueueProcessor.name);

    constructor(
        private readonly writes: KpiSheetWriteService,
        private readonly overdue: KpiSheetOverdueService,
    ) {}

    @Process(KPI_SHEET_JOB_NAME)
    @KpiCallSource(KPI_WORK.kpiSheet)
    async handle(job: Job<KpiSheetQueueJob>): Promise<void> {
        const data = job.data;
        if (data.kind === KPI_SHEET_JOB_KIND.overdueSnapshot) {
            await this.snapshot(job, data);
            return;
        }
        try {
            await this.writes.run(data);
        } catch (error) {
            this.logger.error(
                `${KPI_SHEET_LOG_TAG} ${data.domain}: запись в таблицу упала — ${(error as Error).message}`,
                { telegram: true, domain: data.domain },
            );
        }
    }

    /**
     * Снимок просрочек: сбой пробрасывается — Bull повторит (3 попытки с
     * паузой); на последней — тревога (снимок дня в 23:50 ещё догонит
     * догоняющий в 00:50 и 01:50; у догоняющего — последний шанс).
     */
    private async snapshot(
        job: Job<KpiSheetQueueJob>,
        data: KpiSheetOverdueSnapshotJob,
    ): Promise<void> {
        try {
            await this.overdue.snapshot(data.domain, data.day);
        } catch (error) {
            const last = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
            const line = `${KPI_SHEET_LOG_TAG} ${data.domain}: снимок просрочек за ${data.day} не снят (попытка ${job.attemptsMade + 1}) — ${(error as Error).message}`;
            if (last) {
                this.logger.error(`${line}; попыток больше нет`, {
                    telegram: true,
                    domain: data.domain,
                });
            } else {
                this.logger.warn(line);
            }
            throw error;
        }
    }
}
