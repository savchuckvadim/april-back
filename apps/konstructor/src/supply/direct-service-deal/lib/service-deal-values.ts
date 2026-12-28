import type { IBXDeal } from '@lib/bitrix';
import { INIT_DEAL_RPA_FIELD } from '../../init-deal/lib/init-deal-rpa-fields';
import { buildArmDealValues } from './arm-deal-values';
import { buildDealItemValues } from './deal-item-values';
import type { HandoverContext } from './handover-context';
import { buildManagerDealValues } from './manager-deal-values';
import { buildBaseDealLinkValues } from './service-deal-link';
import { buildSupplyFormDealValues } from './supply-form-deal-values';

/**
 * Поля сервисной сделки: экран отчёта, форма «Поставка», окно передачи и всё
 * непустое из исходной сделки. Порядок важности тот же, что у пути через RPA:
 * сначала свежее (экран и окно), затем исходная сделка.
 */
export const buildServiceDealValues = (
    context: HandoverContext,
    categoryId: string,
): Partial<IBXDeal> => {
    const { dto, portalModel, supplyFlow, sourceDeal, sourceDealId } = context;
    const arm = buildArmDealValues(context);
    const fresh: Partial<IBXDeal> = {
        ...buildDealItemValues(dto.bxDealItems, portalModel),
        ...buildSupplyFormDealValues(dto.supplyReport, portalModel),
        ...buildManagerDealValues(context),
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
        ...buildBaseDealLinkValues(
            portalModel,
            sourceDealId,
            context.isDealOnlyLink,
        ),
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
