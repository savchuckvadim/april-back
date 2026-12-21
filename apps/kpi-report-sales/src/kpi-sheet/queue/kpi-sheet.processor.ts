import { Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { QueueNames } from '@/modules/queue';
import {
    KPI_SHEET_JOB_KIND,
    KPI_SHEET_JOB_NAME,
    KPI_SHEET_LOG_TAG,
    type KpiSheetQueueJob,
} from '@lib/kpi-sheet';
import { KpiSheetOverdueService } from '../services/kpi-sheet-overdue.service';
import { KpiSheetWriteService } from '../services/kpi-sheet-write.service';

/**
 * Воркер очереди записи в Google-таблицы (`QueueNames.KPI_GOOGLE_SHEET`,
 * только kpi-report-sales): ОДИН обработчик — одна задача за раз на
 * инстанс (к Google и Битриксу по одному, порталы по очереди). Виды:
 * запись дней на лист и снимок «Просрочено на конец дня». Сбой — в
 * журнал с тревогой; повторов нет (следующий тик или ночь повторит).
 */
@Processor(QueueNames.KPI_GOOGLE_SHEET)
export class KpiSheetQueueProcessor {
    private readonly logger = new Logger(KpiSheetQueueProcessor.name);

    constructor(
        private readonly writes: KpiSheetWriteService,
        private readonly overdue: KpiSheetOverdueService,
    ) {}

    @Process(KPI_SHEET_JOB_NAME)
    async handle(job: Job<KpiSheetQueueJob>): Promise<void> {
        const data = job.data;
        try {
            switch (data.kind) {
                case KPI_SHEET_JOB_KIND.write:
                    await this.writes.run(data);
                    return;
                case KPI_SHEET_JOB_KIND.overdueSnapshot:
                    await this.overdue.snapshot(data.domain, data.day);
                    return;
            }
        } catch (error) {
            this.logger.error(
                `${KPI_SHEET_LOG_TAG} ${data.domain}: задача ${data.kind} упала — ${(error as Error).message}`,
                { telegram: true, domain: data.domain },
            );
        }
    }
}
