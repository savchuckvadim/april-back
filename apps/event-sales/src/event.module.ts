import { Module } from '@nestjs/common';
import { ColdHookModule } from './cold-hook/hook.module';
import { ColdHookV2Module } from './cold-hook-v2/hook.module';
import { XoDispatchRescueModule } from './shared/xo-dispatch/xo-dispatch-rescue.module';
import { PozvonModule } from './pozvon/pozvon.module';
import { ColdHookTmcModule } from './cold-hook-tmc/cold-hook-tmc.module';
import { LeadHookModule } from './lead-hook/lead-hook.module';
import { EventReportModule } from './event-report/event-report.module';
import { EventReportDeferredModule } from './event-report-deferred/event-report-deferred.module';
import { EventDocumentReportModule } from './event-document-report/event-document-report.module';
import { EventSupportModule } from './event-support/event-support.module';
import { EventSalesBxRecordsModule } from './bx-records/bx-records.module';
import { SalesHooksModule } from './sales-hooks/sales-hooks.module';
import { LeadRequestModule } from './lead-request/lead-request.module';
import { PresentationSurveyModule } from './presentation-survey/presentation-survey.module';
import { ZprFlowModule } from './zpr-flow/zpr-flow.module';
import { PresentationFlowModule } from './presentation-flow/presentation-flow.module';

@Module({
    imports: [
        ColdHookModule,
        ColdHookV2Module,
        // Подстраховка ХО: крон досылает холодный звонок, который не
        // доехал по компании или сделке (хук упал). Контроллеров нет.
        XoDispatchRescueModule,
        // Прозвон роботом автодозвона (gsr): свои ручки, окно, очереди и
        // подстраховка — отдельно от холодного обзвона, удаляется целиком.
        PozvonModule,
        // Холодный обзвон ТМЦ: свои ручка, окно, очередь и подстраховка.
        ColdHookTmcModule,
        LeadHookModule,
        EventReportModule,
        // Досылка хвоста прямого исполнения отчёта (POST /flow/deferred):
        // аддитивно к EventReportModule, существующий flow не трогает.
        EventReportDeferredModule,
        // Поток документов конструктора (КП, счёт, договор, поставка):
        // только воркер очереди, HTTP-ручек нет.
        EventDocumentReportModule,
        EventSupportModule,
        EventSalesBxRecordsModule,
        // Новое семейство sales-хуков: silence + очередь операций + WS
        SalesHooksModule,
        // Карточка заявки/лида для интерфейса «Звонков»
        LeadRequestModule,
        // Легаси-опросник после презентации (хвост/«5К» отдельным запросом)
        PresentationSurveyModule,
        // Сайд-очередь ЗПР-смарта («Звонки По решению»)
        ZprFlowModule,
        // Сайд-очередь смарта «Презентации» (зеркало сделок ОП Презентации)
        PresentationFlowModule,
    ],
    exports: [
        ColdHookModule,
        LeadHookModule,
        EventReportModule,
        EventSupportModule,
        EventSalesBxRecordsModule,
        SalesHooksModule,
        LeadRequestModule,
    ],
})
export class EventModule {}
