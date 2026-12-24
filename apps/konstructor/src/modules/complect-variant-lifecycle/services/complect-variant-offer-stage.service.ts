import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@lib/pbx';
import {
    COMPLECT_VARIANT_SMART_TYPE,
    COMPLECT_VARIANT_STAGE,
    type ComplectVariantStageCode,
} from '@lib/portal-lib/pbx/pbx-complect-variant-smart';
import { ComplectVariantLifecycleService } from './complect-variant-lifecycle.service';

/** Участник документа: нужен только элемент смарта «Варианты комплекта». */
export interface OfferStageVariant {
    variantSmartId?: number | null;
}

/** Стадия варианта, которую ставит документ, и её название для лога. */
interface DocumentStage {
    readonly stage: ComplectVariantStageCode;
    readonly title: string;
}

const OFFER_STAGE: DocumentStage = {
    stage: COMPLECT_VARIANT_STAGE.OFFER,
    title: 'КП',
};
const INVOICE_STAGE: DocumentStage = {
    stage: COMPLECT_VARIANT_STAGE.INVOICE,
    title: 'Счёт',
};

/**
 * Стадия `cvar_offer` участникам КП (README lifecycle, п.1): точка одна —
 * генерация КП, она знает итоговый состав. Общая для PDF-КП; Word-КП v2
 * ставит ту же стадию тем же вызовом у себя в use-case.
 *
 * Best-effort: сбой стадий не ломает КП, оно уже сохранено. Стадия ставится
 * только вперёд: договор обратно в КП не уходит.
 */
@Injectable()
export class ComplectVariantOfferStageService {
    private readonly logger = new Logger(ComplectVariantOfferStageService.name);

    constructor(private readonly pbx: PBXService) {}

    async markOffer(
        domain: string,
        variants: readonly OfferStageVariant[] | null | undefined,
    ): Promise<void> {
        await this.mark(domain, variants, OFFER_STAGE);
    }

    /**
     * Стадия `cvar_invoice` варианту, по которому выставлен счёт (ручка
     * «только счёт»). Те же правила: только вперёд, сбой не бросается.
     */
    async markInvoice(
        domain: string,
        variants: readonly OfferStageVariant[] | null | undefined,
    ): Promise<void> {
        await this.mark(domain, variants, INVOICE_STAGE);
    }

    /**
     * Принадлежит ли элемент смарта «Варианты комплекта» сделке (родитель
     * элемента — сделка, `parentId2`). `false`: элемент чужой сделки, не
     * найден или смарта нет на портале. Ошибка чтения (портал недоступен)
     * тоже `false`: вариант, который не удалось проверить, не используется.
     */
    async belongsToDeal(
        domain: string,
        dealId: number,
        variantSmartId: number,
    ): Promise<boolean> {
        try {
            const { bitrix, PortalModel } = await this.pbx.init(domain);
            const smart = PortalModel.getSmartByType(
                COMPLECT_VARIANT_SMART_TYPE,
            );
            if (!smart?.entityTypeId) return false;
            const response = await bitrix.item.get(
                String(variantSmartId),
                String(smart.entityTypeId),
                ['id', 'parentId2'],
            );
            const item = response?.result?.item;
            return Number(item?.parentId2) === dealId;
        } catch (error) {
            this.logger.warn(
                `${domain}: принадлежность варианта ${variantSmartId} сделке ${dealId} не проверена: ${error instanceof Error ? error.message : String(error)}`,
            );
            return false;
        }
    }

    private async mark(
        domain: string,
        variants: readonly OfferStageVariant[] | null | undefined,
        { stage, title }: DocumentStage,
    ): Promise<void> {
        const ids = (variants ?? [])
            .map(variant => Number(variant.variantSmartId))
            .filter(id => Number.isFinite(id) && id > 0);
        if (!ids.length) return;
        try {
            const { bitrix, PortalModel } = await this.pbx.init(domain);
            const lifecycle = new ComplectVariantLifecycleService(
                bitrix,
                PortalModel,
            );
            await lifecycle.markStageForward(domain, ids, stage);
        } catch (error) {
            this.logger.warn(
                `${domain}: стадия ${title} вариантам не проставлена: ${error instanceof Error ? error.message : String(error)}`,
            );
        }
    }
}
