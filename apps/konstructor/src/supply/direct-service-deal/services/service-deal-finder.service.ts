import { Injectable } from '@nestjs/common';
import { BitrixService, IBXDeal } from '@lib/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { toPositiveId } from '../../init-supply/lib/init-supply-contacts';
import { ExistingServiceDealDto } from '../dto/direct-service-deal.dto';
import { buildHandoverOrigin } from '../lib/handover-origin';
import {
    baseDealLinkFieldId,
    buildBaseDealLinkFilterValues,
} from '../lib/service-deal-link';

const DEAL_SELECT = ['ID', 'TITLE', 'STAGE_ID', 'DATE_CREATE', 'ORIGIN_ID'];

/** Чья сервисная сделка нужна: базовая сделка и компания клиента. */
export interface ServiceDealSearch {
    bitrix: BitrixService;
    portalModel: PortalModel;
    sourceDealId: number;
    companyId: number | null;
}

/**
 * Поиск сервисной сделки, уже созданной по базовой сделке отдела продаж.
 *
 * Сначала по полю-связи (`to_sale_deal`): точное совпадение. Поля на портале
 * нет или по нему ничего не нашлось: по компании в сервисной воронке. Такая
 * связь только вероятная, поэтому у находки пометка `matchedBy: 'company'`.
 * Закрытые сделки не предлагаются: обновлять в них уже нечего.
 *
 * Сбой чтения поднимается наружу: без ответа Битрикса неизвестно, есть ли
 * сделка, и создавать вторую нельзя.
 */
@Injectable()
export class ServiceDealFinderService {
    /**
     * Сделка, которую уже создала эта же операция: прошлый запрос оборвался
     * после записи.
     *
     * Метка сверяется и в ответе: фильтр по незнакомому полю Битрикс молча
     * пропускает, и последней оказалась бы чужая сделка.
     */
    async findByOperation(
        bitrix: BitrixService,
        operationId: string,
    ): Promise<number | null> {
        const deal = await this.lastDeal(
            bitrix,
            buildHandoverOrigin(operationId),
        );
        return deal?.ORIGIN_ID === operationId ? toPositiveId(deal.ID) : null;
    }

    /** Открытая сервисная сделка по этой продаже; нет такой — null. */
    async find({
        bitrix,
        portalModel,
        sourceDealId,
        companyId,
    }: ServiceDealSearch): Promise<ExistingServiceDealDto | null> {
        const category = portalModel.getDealCategoryByCode(
            PbxDealCategoryCodeEnum.service_base,
        );
        if (!category) return null;
        const open = { CATEGORY_ID: category.bitrixId, CLOSED: 'N' };

        const linkFieldId = baseDealLinkFieldId(portalModel);
        if (linkFieldId) {
            const byLink = await this.lastDeal(bitrix, {
                ...open,
                [linkFieldId]: buildBaseDealLinkFilterValues(sourceDealId),
            });
            if (byLink) return toExisting(byLink, 'link');
        }

        if (!companyId) return null;
        const byCompany = await this.lastDeal(bitrix, {
            ...open,
            COMPANY_ID: String(companyId),
        });
        return byCompany ? toExisting(byCompany, 'company') : null;
    }

    /** Самая свежая сделка по фильтру. */
    private async lastDeal(
        bitrix: BitrixService,
        filter: Record<string, unknown>,
    ): Promise<IBXDeal | null> {
        const response = await bitrix.deal.getList(
            filter as Partial<IBXDeal>,
            DEAL_SELECT,
            { ID: 'DESC' },
        );
        return response?.result?.[0] ?? null;
    }
}

const textOrNull = (value: unknown): string | null =>
    typeof value === 'string' && value ? value : null;

const toExisting = (
    deal: IBXDeal,
    matchedBy: ExistingServiceDealDto['matchedBy'],
): ExistingServiceDealDto => ({
    id: Number(deal.ID),
    title: textOrNull(deal.TITLE),
    stageId: textOrNull(deal.STAGE_ID),
    createdAt: textOrNull(deal.DATE_CREATE),
    matchedBy,
});
