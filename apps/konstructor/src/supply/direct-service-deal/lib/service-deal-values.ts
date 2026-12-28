import type { IBXDeal } from '@lib/bitrix';
import { INIT_DEAL_RPA_FIELD } from '../../init-deal/lib/init-deal-rpa-fields';
import { buildArmDealValues } from './arm-deal-values';
import type { HandoverContext } from './handover-context';
import { buildBaseDealLinkValues } from './service-deal-link';
import { buildSupplyFormDealValues } from './supply-form-deal-values';

/**
 * Поля сервисной сделки: форма «Поставка», окно передачи и всё непустое из
 * исходной сделки. Порядок важности тот же, что у пути через RPA: сначала
 * свежее (форма и окно), затем исходная сделка.
 */
export const buildServiceDealValues = (
    context: HandoverContext,
    categoryId: string,
): Partial<IBXDeal> => {
    const { dto, portalModel, supplyFlow, sourceDeal, sourceDealId } = context;
    const arm = buildArmDealValues(
        context.armIds,
        context.registrationList,
        portalModel,
    );
    const fresh: Partial<IBXDeal> = {
        ...buildSupplyFormDealValues(dto.supplyReport, portalModel),
        ...arm.client,
        ...arm.complect,
    };
    // id комплектов показаны в окне: менеджер их убрал — из исходной сделки
    // старые возвращаться не должны
    const taken = arm.complectFieldId
        ? { ...fresh, [arm.complectFieldId]: '' }
        : fresh;

    const values: Partial<IBXDeal> = {
        ...fresh,
        ...supplyFlow.pickBaseDealValues(sourceDeal, taken),
        // текущие договор, счёт и отчёт у сервисной сделки свои
        ...supplyFlow.buildClearedDocumentValues(),
        ...buildBaseDealLinkValues(portalModel, sourceDealId),
        TITLE: sourceDeal.TITLE ?? '',
        CATEGORY_ID: categoryId,
        COMPANY_ID: sourceDeal.COMPANY_ID ?? '',
        ASSIGNED_BY_ID: String(dto.managerOsId),
    };

    const contractEnd =
        values[
            portalModel.getDealFieldBitrixIdByCode(
                INIT_DEAL_RPA_FIELD.contractEnd,
            )
        ];
    const stageId = supplyFlow.resolveStageIdByContractEnd(
        typeof contractEnd === 'string' ? contractEnd : null,
    );
    return stageId ? { ...values, STAGE_ID: stageId } : values;
};
