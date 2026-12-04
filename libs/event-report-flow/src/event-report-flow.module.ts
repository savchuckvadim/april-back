import { Module } from '@nestjs/common';
import { AppCacheServiceModule } from '@lib/app-cache';
import { RedisModule } from '@lib/core/redis/redis.module';
import { QueueModule } from '@lib/queue';
import { EventFlowStatusService } from './status/event-flow-status.service';
import { EventFlowSubjectLockService } from './subject-lock/event-flow-subject-lock.service';
import { EventFlowEnqueueService } from './enqueue/event-flow-enqueue.service';
import { EventReportJournalStore } from './journal/event-report-journal.store';
import { KpiResendStore } from './kpi-resend/kpi-resend.store';

/**
 * Общая часть потока отчёта «Звонков» для event-sales и админки: статус
 * операции, замок дела, постановка в очередь, журнал отчётов на 3 дня и
 * состояние «Дослать KPI». Только сервисы — контроллеры живут в
 * приложениях (ai/rules/app-api-surface.md).
 *
 * AppCacheServiceModule глобальный, но импортируется явно: в админке
 * статус операции читается только этим модулем.
 */
@Module({
    imports: [QueueModule, RedisModule, AppCacheServiceModule],
    providers: [
        EventFlowStatusService,
        EventFlowSubjectLockService,
        EventFlowEnqueueService,
        EventReportJournalStore,
        KpiResendStore,
    ],
    exports: [
        EventFlowStatusService,
        EventFlowSubjectLockService,
        EventFlowEnqueueService,
        EventReportJournalStore,
        KpiResendStore,
    ],
})
export class EventReportFlowModule {}
