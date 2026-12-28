import { Injectable } from '@nestjs/common';
import { IBXProductRowRow } from '@/modules/bitrix';
import { PBXService } from '@/modules/pbx';
import { delay } from '@/shared';
import { IOrkDeal, OrkDealsService } from '../services/ork-deals.service';
import { OrkActsProductRowsService } from '../services/product-rows/product-row.service';
import { ActSmartResolver } from '../services/smart/act-smart.resolver';
import {
    ISmartActItemsByDealResult,
    SmartActItemsService,
} from '../services/smart/smart-act-items.service';
import { coefficientFromDealMeasureName } from '../services/smart/utils/deal-product-coefficient.util';

export interface IDealWithRows {
    deal: IOrkDeal;
    rows: IBXProductRowRow[];
    productQuantity: number;
    /** Сколько месяцев покрывает единица товара: 1, 3, 6, 12, 24. */
    productCoefficient: number;
    smartItems: ISmartActItemsByDealResult;
}

/** Пауза между сделками: пересчёт всего портала не должен занимать Битрикс. */
const DEAL_PAUSE_MS = 2000;

/** Сделки портала вместе с товарами и актами — данные для плана сверки. */
@Injectable()
export class OrkActsUpdateUseCase {
    constructor(
        private readonly pbx: PBXService,
        private readonly orkDealsService: OrkDealsService,
        private readonly actSmart: ActSmartResolver,
        private readonly smartActItems: SmartActItemsService,
    ) {}

    async execute(
        domain: string,
        dealId?: number,
    ): Promise<{ dealsWithRows: IDealWithRows[] }> {
        const { bitrix, PortalModel } = await this.pbx.init(domain);
        const act = await this.actSmart.resolve(domain, PortalModel);
        const deals = await this.orkDealsService.load(
            bitrix,
            PortalModel,
            dealId,
        );
        const productRows = new OrkActsProductRowsService(bitrix);

        const dealsWithRows: IDealWithRows[] = [];
        for (const deal of deals) {
            const id = Number(deal.deal.ID);
            const rows = (await productRows.getDealProductRows(id)) ?? [];
            dealsWithRows.push({
                deal,
                rows,
                productQuantity: Number(rows[0]?.quantity ?? 1),
                productCoefficient: coefficientFromDealMeasureName(
                    rows[0]?.measureName,
                ),
                smartItems: await this.smartActItems.getSmartActItemsByDeal(
                    bitrix,
                    act,
                    id,
                ),
            });
            await delay(DEAL_PAUSE_MS);
        }
        return { dealsWithRows };
    }
}
