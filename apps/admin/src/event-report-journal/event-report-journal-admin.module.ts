import { Module } from '@nestjs/common';
import { QueueModule } from '@lib/queue';
import { EventReportFlowModule } from '@lib/event-report-flow';
import { EventReportJournalController } from './controllers/event-report-journal.controller';
import { EventReportKpiResendController } from './controllers/event-report-kpi-resend.controller';
import { EventReportJournalReadService } from './services/event-report-journal-read.service';
import { EventReportRetryAdminService } from './services/event-report-retry-admin.service';
import { EventReportKpiResendAdminService } from './services/event-report-kpi-resend-admin.service';

/**
 * «Отчёты с ошибкой» (`admin/event-report-journal`) — только в apps/admin:
 * журнал отчётов «Звонков» за 3 дня, «Повторить» и «Дослать KPI». Журнал,
 * статус операции, замок дела и постановка — общие с event-sales
 * (@lib/event-report-flow); воркеры отчёта и «Дослать KPI» — в event-sales
 * (ai/rules/app-api-surface.md, heavy-endpoint-queue.md).
 */
@Module({
    imports: [EventReportFlowModule, QueueModule],
    controllers: [EventReportJournalController, EventReportKpiResendController],
    providers: [
        EventReportJournalReadService,
        EventReportRetryAdminService,
        EventReportKpiResendAdminService,
    ],
})
export class EventReportJournalAdminModule {}
