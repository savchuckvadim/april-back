import { Logger } from '@nestjs/common';
import { BitrixService, IBXDeal } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { SalesBatchGroupBuffer } from '../../shared/batch';
import { TMC_MANAGER_FIELD_CODE } from '../../event-report/services/deal/tmc-manager.util';
import { EnumColdCallEntityType } from '../../cold-hook-v2/dto/cold.dto';
import { coldDealOwnerFields } from '../../cold-hook-v2/lib/cold-deal-owner-fields';
import { ColdNewDealClient } from '../../cold-hook-v2/lib/cold-new-deal-client';
import {
    ColdOwner,
    ownerKey,
} from '../../cold-hook-v2/services/enities/cold-owner.type';
import { ColdPortalDealModel } from '../../cold-hook-v2/services/enities/deal/cold-portal-deal.model';
import { IColdCallEventData } from '../../cold-hook-v2/services/enities/entity/cold-call-bx-entity.flow.service';
import { ColdEntityCodesEnum } from '../../cold-hook-v2/services/enities/entity/cold-entity.type';
import { EventEntityModel } from '../../cold-hook-v2/services/enities/entity/event-entity.model';

/**
 * Поля обзвона отдела продаж, которых обзвон ТМЦ не касается:
 *  - «Менеджер по продажам» — сотрудник ТМЦ им не становится;
 *  - `xo_*` — по дате ХО без сделки ХО подстраховка отдела продаж сочла бы
 *    клиента потерянным и поставила бы ему обычный обзвон.
 */
const SALES_ONLY_CODES: readonly ColdEntityCodesEnum[] = [
    ColdEntityCodesEnum.manager_op,
    ColdEntityCodesEnum.xo_name,
    ColdEntityCodesEnum.xo_date,
    ColdEntityCodesEnum.xo_responsible,
    ColdEntityCodesEnum.xo_created,
];

/** Поля события, которые обзвон ТМЦ пишет в компанию и в свою сделку. */
export const TMC_ENTITY_CODES: readonly ColdEntityCodesEnum[] = Object.values(
    ColdEntityCodesEnum,
).filter(code => !SALES_ONLY_CODES.includes(code));

/**
 * Новая сделка ТМЦ холодного обзвона: воронка ТМЦ, стадия «Создан»,
 * ответственный и «Менеджер ТМЦ» — сотрудник из хука.
 */
export class TmcColdDealService {
    private readonly logger = new Logger(TmcColdDealService.name);

    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
        private readonly writeOpHistory: boolean,
    ) {}

    /** Возвращает ссылку `$result[…]` на создаваемую сделку. */
    create(
        data: IColdCallEventData,
        owner: ColdOwner,
        buffer: SalesBatchGroupBuffer,
        client: ColdNewDealClient,
    ): string {
        const target = new ColdPortalDealModel(
            this.portal,
        ).getTargetStageBitrixId(PbxDealCategoryCodeEnum.tmc_base);
        if (!target) {
            throw new Error('воронка ТМЦ или её стадия «Создан» не настроена');
        }
        const model = new EventEntityModel(
            this.portal,
            null,
            EnumColdCallEntityType.DEAL,
            data.name,
            data.deadline,
            data.responsibleId,
            data.xoCreated,
            this.writeOpHistory,
        );
        const managerField = this.portal.getEntityFieldByCode(
            'deal',
            TMC_MANAGER_FIELD_CODE,
        );
        const fields: Partial<IBXDeal> = {
            TITLE: client.baseDealTitle ?? model.getEventName(),
            CATEGORY_ID: target.categoryId,
            STAGE_ID: target.stageId,
            ASSIGNED_BY_ID: String(data.responsibleId),
            ...coldDealOwnerFields(owner, true, client),
            ...model.getNextValues(TMC_ENTITY_CODES),
            ...(managerField?.bitrixId
                ? {
                      [`UF_CRM_${managerField.bitrixId}`]: String(
                          data.responsibleId,
                      ),
                  }
                : {}),
        };
        const key = `new_tmc_deal_${ownerKey(owner)}`;
        this.logger.log(
            `[deal] обзвон ТМЦ owner=${ownerKey(owner)} cmdKey=${key} ` +
                `стадия=${target.stageId} ответственный=${data.responsibleId}`,
        );
        buffer.queue(() => this.bitrix.batch.deal.set(key, fields));
        return `$result[${key}]`;
    }
}
