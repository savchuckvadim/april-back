import { BitrixService, IBXDeal, IBXLead } from '@/modules/bitrix';
import { ResolvedColdTarget } from '../services/target/cold-target.types';
import { ownerFromTarget } from '../services/enities/cold-owner.type';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import {
    ColdCallBxEntityFlowService,
    IColdCallBxEntityData,
} from '../services/enities/entity/cold-call-bx-entity.flow.service';
// import { Logger } from '@nestjs/common';
import { ColdDealFlowService } from '../services/enities/deal/cold-deal.flow.service';
// Буфер — ОДИН на все хуки (правило SALES_HOOKS_GUIDE): своей копии у v2 нет.
import { SalesBatchGroupBuffer as ColdHookBatchGroupBuffer } from '../../shared/batch';
import {
    ColdTaskFlowService,
    IColdTaskFlow,
} from '../services/enities/task/cold-tasks.flow.service';
import { ColdListFlowService } from '../services/enities/kpi-list/cold-list.flow.service';
import { BitrixDateTime } from '@lib/shared/lib/date';
import { EnumColdCallEntityType } from '../dto/cold.dto';
import { IColdCallEventData } from '../services/enities/entity/cold-call-bx-entity.flow.service';
import {
    ColdNewDealClient,
    EMPTY_COLD_NEW_DEAL_CLIENT,
} from '../lib/cold-new-deal-client';
import {
    COLD_FLOW_DEFAULT_OPTIONS,
    ColdFlowOptions,
} from '../lib/cold-flow-options';
import { KEEP_WORK_ENTITY_CODES } from '../services/enities/entity/cold-entity.type';

export class ColdCallV2UseCase {
    // private readonly logger = new Logger(ColdCallV2UseCase.name);
    constructor(
        private readonly portal: PortalModel,
        private readonly bitrix: BitrixService,
        /** false — «ОП Текущая история работы» не трогаем (старый формат gsirk). */
        private readonly writeOpHistory: boolean = true,
        /** false — ответственного компании не меняем (`xo_start_company_follows_responsible`). */
        private readonly companyFollowsResponsible: boolean = true,
    ) {}

    /**
     * Одна цель = одна группа в буфере. Все команды цели (update владельца,
     * base/cold deal upsert, task add, list.element add) гарантированно
     * уходят в один HTTP-batch — $result[cmdKey] валиден между сделкой →
     * задачей → элементом списка.
     *
     * Корень-компания — как v1; корень-сделка (v2, шаг 6): отдельного
     * update владельца нет (основную и так пишет deal-flow), сделки без
     * COMPANY_ID, привязки через сделки/лид/контакт входной.
     * `lead` пока не используется — параметр оставлен под работу с лидом.
     * `client` — контакты клиента и название для НОВЫХ сделок.
     * `options.keepWork` (режим «клиент в работе → поставить работающему»):
     * основная и компания остаются на своих ответственных, принятие работы
     * не пишется; стадия основной — по `options.resetBaseStage`.
     */
    async flow(
        target: ResolvedColdTarget,
        baseDeal: IBXDeal | null,
        lead: IBXLead | null,
        buffer: ColdHookBatchGroupBuffer,
        client: ColdNewDealClient = EMPTY_COLD_NEW_DEAL_CLIENT,
        options: ColdFlowOptions = COLD_FLOW_DEFAULT_OPTIONS,
    ) {
        const data = target.hook;
        const owner = ownerFromTarget(target);
        /*
         * fromBitrixField, а не fromPortalInput: дедлайн мог прийти не из
         * запроса, а из поля карточки — там Битрикс отдаёт ISO со
         * смещением, на котором fromPortalInput бросает. Резолвер уже
         * нормализовал значение, но полагаться на это по всей цепочке
         * незачем: разбор обеих форм ничего не стоит.
         */
        const deadline =
            BitrixDateTime.fromBitrixField(
                data.deadline,
                this.portal.getTimezone(),
            ) ?? BitrixDateTime.now(this.portal.getTimezone());

        const dealsFlowService = new ColdDealFlowService(
            this.bitrix,
            this.portal,
            this.writeOpHistory,
        );
        const entityFlowService = new ColdCallBxEntityFlowService(
            this.bitrix,
            this.portal,
            this.writeOpHistory,
            // Работающему ставим звонок, а не передаём клиента: компания
            // остаётся на своём ответственном, что бы ни говорила настройка.
            this.companyFollowsResponsible && !options.keepWork,
        );
        const taskFlowService = new ColdTaskFlowService(
            this.bitrix,
            this.portal,
        );
        const listFlowService = new ColdListFlowService(
            this.bitrix,
            this.portal,
        );
        const eventData: IColdCallEventData = {
            name: data.name,
            deadline,
            responsibleId: data.responsible,
            xoCreated: data.created,
        };
        if (target.kind === 'company' && target.company) {
            const entityFlowData: IColdCallBxEntityData = {
                ...eventData,
                entity: target.company,
                // Сущность-владелец здесь ВСЕГДА компания, каким бы ни был
                // вход хука: v1 брал тип из хука, и вход-сделка с компанией
                // (до v2 он сюда не доходил) обновил бы по batch.deal СДЕЛКУ
                // с id компании.
                entityType: EnumColdCallEntityType.COMPANY,
            };
            // Работающему ставим звонок: в его компанию — только история.
            entityFlowService.flow(
                entityFlowData,
                buffer,
                options.keepWork ? KEEP_WORK_ENTITY_CODES : undefined,
            );
        }
        const { baseDealId, xoDealId } = dealsFlowService.flow(
            eventData,
            owner,
            baseDeal,
            buffer,
            client,
            options,
        );

        const taskFlowData: IColdTaskFlow = {
            deadline,
            responsibleId: Number(data.responsible),
            owner,
            baseDealId,
            xoDealId,
            name: data.name,
        };
        taskFlowService.createNextTask(taskFlowData, buffer);

        /**
         * KPI + History элементы.
         * Создаются в этом же HTTP-batch, что и сделки/задача —
         * crm-поле элемента ссылается на $result[...] сделок.
         */
        listFlowService.flow(
            {
                name: data.name,
                deadline,
                createdId: data.created,
                responsibleId: data.responsible,
                owner,
                baseDealId,
                xoDealId,
            },
            buffer,
        );
        void lead;

        await buffer.endGroup();
    }
}
