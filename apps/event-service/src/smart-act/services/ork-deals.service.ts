import { Injectable } from '@nestjs/common';
import { BitrixService, IBXDeal } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PortalDealServiceStageCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import {
    requireServiceStageIds,
    ServiceDealsReader,
} from '../../service-deals';
import {
    DealPerodDataService,
    IOrkDealPeriodData,
} from './ork-deals/deal-perod-data.service';

export interface IOrkDeal {
    deal: IBXDeal;
    periodData: IOrkDealPeriodData;
}

/** Сделки, по которым сверяются акты: проваленные и открытые сервисные. */
@Injectable()
export class OrkDealsService {
    constructor(private readonly periodData: DealPerodDataService) {}

    async load(
        bitrix: BitrixService,
        portal: PortalModel,
        dealId?: number,
    ): Promise<IOrkDeal[]> {
        const reader = new ServiceDealsReader(bitrix, portal);
        const failStage = requireServiceStageIds(portal, [
            PortalDealServiceStageCodeEnum.fail,
        ]);
        const failed = await reader.onStages([...failStage.values()], dealId);
        const open = await reader.open(dealId);
        return [...failed, ...open].map(deal => ({
            deal,
            periodData: this.periodData.getDealPeriodData(deal, portal),
        }));
    }
}
