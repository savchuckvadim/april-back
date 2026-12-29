import { UnprocessableEntityException } from '@nestjs/common';
import { IBXDeal } from '@lib/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import type { DealSendDto, DealSendWarning } from '../dto/deal-send.dto';
import {
    finalStageIdsOf,
    resolveCreateStageId,
} from './deal-create-stage.util';

/** Что нужно от запроса для создания сделки. */
export type DealCreateSource = Pick<
    DealSendDto,
    'domain' | 'userId' | 'companyId' | 'dealName' | 'categoryCode' | 'opened'
>;

/** Поля crm.deal.add и о чём предупредить менеджера. */
export interface DealCreateFields {
    values: Partial<IBXDeal>;
    warnings: DealSendWarning[];
    /** Стадии этой воронки, на которых сделка закончена. */
    finalStageIds: string[];
}

/**
 * Поля новой сделки: sales_base, стадия «Документы» (решение владельца
 * 11.11.2026), сразу с компанией, ответственным и поставщиком — фронт читает
 * сделку, как только она появилась. Остальные поля дописывает задание.
 *
 * Нет воронки — 422 без создания. `fields` — поля сделки, уже переведённые в
 * поля портала.
 */
export const buildDealCreateFields = (
    source: DealCreateSource,
    portalModel: PortalModel,
    fields: Partial<IBXDeal>,
): DealCreateFields => {
    const categoryCode =
        source.categoryCode ?? PbxDealCategoryCodeEnum.sales_base;
    const category = portalModel.getDealCategoryByCode(categoryCode);
    if (!category) {
        throw new UnprocessableEntityException(
            `На портале ${source.domain} нет воронки сделок "${categoryCode}"`,
        );
    }

    const warnings: DealSendWarning[] = [];
    const values: Partial<IBXDeal> = {
        TITLE: source.dealName ?? '',
        CATEGORY_ID: category.bitrixId,
        OPENED: source.opened === false ? 'N' : 'Y',
        // как легаси addDeal; OPPORTUNITY не шлём — сумму считают строки
        CURRENCY_ID: 'RUB',
        PROBABILITY: 30,
    };
    // «Документы» — только для продажной воронки: у других её нет
    if (categoryCode === PbxDealCategoryCodeEnum.sales_base) {
        const stageId = resolveCreateStageId(category);
        if (stageId) values.STAGE_ID = stageId;
        else warnings.push('stage_not_found');
    }
    if (source.userId) values.ASSIGNED_BY_ID = String(source.userId);
    if (source.companyId) values.COMPANY_ID = String(source.companyId);

    const providerFieldId =
        portalModel.getDealFieldBitrixIdByCode('document_provider');
    if (providerFieldId && fields[providerFieldId] !== undefined) {
        values[providerFieldId] = fields[providerFieldId];
    }
    return { values, warnings, finalStageIds: finalStageIdsOf(category) };
};
