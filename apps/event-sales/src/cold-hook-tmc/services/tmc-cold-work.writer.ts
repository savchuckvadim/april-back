import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { BitrixDateTime } from '@lib/shared/lib/date';
import { EnumColdCallEntityType } from '../../cold-hook-v2/dto/cold.dto';
import { ColdNewDealClient } from '../../cold-hook-v2/lib/cold-new-deal-client';
import { ownerFromTarget } from '../../cold-hook-v2/services/enities/cold-owner.type';
import {
    ColdCallBxEntityFlowService,
    IColdCallEventData,
} from '../../cold-hook-v2/services/enities/entity/cold-call-bx-entity.flow.service';
import { ColdListFlowService } from '../../cold-hook-v2/services/enities/kpi-list/cold-list.flow.service';
import { ColdTaskFlowService } from '../../cold-hook-v2/services/enities/task/cold-tasks.flow.service';
import { ResolvedColdTarget } from '../../cold-hook-v2/services/target/cold-target.types';
import { SalesBatchGroupBuffer } from '../../shared/batch';
import { TMC_ENTITY_CODES, TmcColdDealService } from './tmc-cold-deal.service';

/**
 * Запись обзвона ТМЦ: компания, одна сделка в воронке ТМЦ, задача и строки
 * показателей — одной группой буфера, потому что задача и показатели
 * ссылаются на новую сделку через `$result[…]`.
 */
export class TmcColdWorkWriter {
    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
        private readonly options: {
            /** Писать «ОП Текущая история работы». */
            writeOpHistory: boolean;
            /** Ответственный компании — сотрудник ТМЦ. */
            companyFollows: boolean;
        },
    ) {}

    async write(
        target: ResolvedColdTarget,
        client: ColdNewDealClient,
        buffer: SalesBatchGroupBuffer,
    ): Promise<void> {
        const { writeOpHistory, companyFollows } = this.options;
        const owner = ownerFromTarget(target);
        const event = this.eventOf(target);
        if (target.company) {
            new ColdCallBxEntityFlowService(
                this.bitrix,
                this.portal,
                writeOpHistory,
                companyFollows,
            ).flow(
                {
                    ...event,
                    entity: target.company,
                    entityType: EnumColdCallEntityType.COMPANY,
                },
                buffer,
                TMC_ENTITY_CODES,
            );
        }
        const dealId = new TmcColdDealService(
            this.bitrix,
            this.portal,
            writeOpHistory,
        ).create(event, owner, buffer, client);
        const work = {
            name: event.name,
            deadline: event.deadline,
            owner,
            baseDealId: null,
            xoDealId: dealId,
        };
        new ColdTaskFlowService(this.bitrix, this.portal).createNextTask(
            { ...work, responsibleId: Number(event.responsibleId) },
            buffer,
        );
        new ColdListFlowService(this.bitrix, this.portal).flow(
            {
                ...work,
                createdId: event.xoCreated,
                responsibleId: event.responsibleId,
            },
            buffer,
        );
        await buffer.endGroup();
    }

    private eventOf({ hook }: ResolvedColdTarget): IColdCallEventData {
        const timezone = this.portal.getTimezone();
        return {
            name: hook.name,
            deadline:
                BitrixDateTime.fromBitrixField(hook.deadline, timezone) ??
                BitrixDateTime.now(timezone),
            responsibleId: hook.responsible,
            xoCreated: hook.created,
        };
    }
}
