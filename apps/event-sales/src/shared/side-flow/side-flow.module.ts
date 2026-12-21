import { Module } from '@nestjs/common';
import { SideFlowGuardService } from './side-flow-guard.service';
import { SideFlowTaskBinderService } from './side-flow-task-binder.service';
import { SideFlowKpiRowBinderService } from './side-flow-kpi-row-binder.service';
import { SideFlowBaseDealResolver } from './side-flow-base-deal.resolver';
import { RedisModule } from '@lib/core/redis/redis.module';
import { KpiListRowLock } from '../kpi-list-flow/services/kpi-list-row-lock.service';

/**
 * Общее для сайд-очередей event-sales (презентации, ЗПР). Сегодня здесь
 * гейт повторной доставки, привязка элемента к задаче и дотяжка базовой
 * сделки по компании: у обеих очередей они одинаковы, и держать две копии
 * одного правила означало бы починить его однажды в одной из них.
 *
 * Ни один из сервисов не хранит инстанс Битрикса — он приходит аргументом
 * от вызывающего потока (правило CLAUDE.md про `this.bitrix`).
 *
 * AppCacheService приходит из глобального AppCacheServiceModule —
 * отдельного импорта не требует (как и в event-report). Redis — замок
 * строки KPI/истории на время дописки ссылки (общий с «Изменить признаки»).
 */
@Module({
    imports: [RedisModule],
    providers: [
        KpiListRowLock,
        SideFlowGuardService,
        SideFlowTaskBinderService,
        SideFlowKpiRowBinderService,
        SideFlowBaseDealResolver,
    ],
    exports: [
        SideFlowGuardService,
        SideFlowTaskBinderService,
        SideFlowKpiRowBinderService,
        SideFlowBaseDealResolver,
    ],
})
export class SideFlowModule {}
