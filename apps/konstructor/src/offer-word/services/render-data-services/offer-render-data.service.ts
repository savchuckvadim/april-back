import { OfferRenderInput } from '../../types/offer-render-input.type';
import { Injectable } from '@nestjs/common';
import { ProviderService } from '@lib/portal-lib/konstructor/provider';

import {
    IAlternativeComplectsRenderData,
    IComplectSectionsRenderData,
    IInfoblocksRenderData,
    OfferRenderInfoblocksService,
} from './offer-render-infoblocks.service';
import {
    IProductRenderData,
    ITotalRowRenderData,
    OfferRenderPriceService,
} from './offer-render-price.service';
import {
    IProviderRqRenderData,
    OfferRenderProviderRqService,
} from './offer-render-provider-rq.service';
import {
    IOfferRenderRecipientData,
    OfferRenderRecipientService,
} from './offer-render-recipient.service';
import {
    IOfferRenderManagerData,
    OfferRenderManagerService,
} from './offer-render-manager.service';
import {
    IGeneralProductRenderItemData,
    OfferRenderGeneralProductService,
} from './offer-render-general-product.service';
import { getWithTax } from '@app/konstructor/document-generate/lib/get-with-tax.util';

/**
 * Печатать ли сопроводительное письмо. Метка для условного блока Word-шаблона:
 * `{#WithLetter}…{/WithLetter}` вокруг письма и подписи с печатью. Всегда есть
 * в данных (по умолчанию true), иначе блок в шаблоне пропал бы у запроса без
 * поля. Текст письма и подпись лежат в самом файле шаблона, поэтому шаблон без
 * такого блока печатает письмо при любом значении.
 */
export interface IOfferLetterRenderData {
    WithLetter: boolean;
}

export type IOfferWordRenderData = IOfferLetterRenderData &
    IInfoblocksRenderData &
    IComplectSectionsRenderData &
    IAlternativeComplectsRenderData &
    IProductRenderData &
    IProviderRqRenderData &
    IOfferRenderRecipientData &
    IOfferRenderManagerData &
    IGeneralProductRenderItemData &
    Partial<ITotalRowRenderData>;

@Injectable()
export class OfferRenderDataService {
    constructor(
        private readonly providerService: ProviderService,
        private readonly offerRenderInfoblocksService: OfferRenderInfoblocksService,
        private readonly offerRenderPriceService: OfferRenderPriceService,
        private readonly offerRenderGeneralProductService: OfferRenderGeneralProductService,
        private readonly offerRenderProviderRqService: OfferRenderProviderRqService,
        private readonly offerRenderRecipientService: OfferRenderRecipientService,
        private readonly offerRenderManagerService: OfferRenderManagerService,
    ) {}

    public async getOfferRenderData(
        dto: OfferRenderInput,
    ): Promise<IOfferWordRenderData> {
        const withTotal = this.getWithTotalFlag(dto);

        const provider = await this.providerService.findById(
            Number(dto.providerId),
        );

        const providerRq = this.offerRenderProviderRqService.renderProviderRq(
            provider ?? null,
        );

        const withTax = getWithTax(provider, dto.contractType);

        const infoblocks = await this.renderDoumentInfoblocks(dto);
        const productPrices = this.offerRenderPriceService.renderProductPrices(
            dto.rows,
            dto.contract,
            withTax,
        );
        const generalProduct =
            this.offerRenderGeneralProductService.renderTotalPrice(
                dto.total,
                dto.contract.aprilName || dto.contract.bitrixName,
                dto.contract.prepayment,
                withTax,
            );
        const recipient = this.offerRenderRecipientService.getData(
            dto.recipient,
        );
        const manager = this.offerRenderManagerService.getData(dto.manager);
        let totalPrice: ITotalRowRenderData | null = null;
        if (withTotal) {
            // КП: итоги без договорной логики бюджетников + цена за месяц
            totalPrice = this.offerRenderPriceService.renderTotalPrice(
                dto.total,
                withTax,
            );
        }
        // запрос без поля печатает письмо, как раньше
        const letter: IOfferLetterRenderData = {
            WithLetter: dto.withLetter !== false,
        };
        const renderData = this.createRenderData(
            letter,
            providerRq,
            infoblocks,
            productPrices,
            generalProduct,
            recipient,
            manager,
            totalPrice,
        );

        return renderData;
    }

    private createRenderData(
        letter: IOfferLetterRenderData,
        providerRq: IProviderRqRenderData,
        infoblocks: IInfoblocksRenderData &
            IComplectSectionsRenderData &
            IAlternativeComplectsRenderData,
        productPrices: IProductRenderData,
        generalProduct: IGeneralProductRenderItemData,
        recipient: IOfferRenderRecipientData,
        manager: IOfferRenderManagerData,
        totalPrice: ITotalRowRenderData | null,
    ): IOfferWordRenderData {
        return {
            ...letter,
            ...providerRq,
            ...infoblocks,
            ...productPrices,
            ...generalProduct,
            ...recipient,
            ...manager,
            ...(totalPrice ?? {}),
        };
    }

    private async renderDoumentInfoblocks(
        dto: OfferRenderInput,
    ): Promise<
        IInfoblocksRenderData &
            IComplectSectionsRenderData &
            IAlternativeComplectsRenderData
    > {
        return await this.offerRenderInfoblocksService.renderInfoblocks(dto);
    }

    private getWithTotalFlag(dto: OfferRenderInput): boolean {
        const withAlternative = dto.sets.alternative.length > 0;
        return !withAlternative;
    }
}
