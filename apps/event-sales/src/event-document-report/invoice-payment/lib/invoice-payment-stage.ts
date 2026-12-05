import {
    getSalesBaseStageOrder,
    PBX_DEAL_SALES_BASE_STAGE_CODE,
    PbxDealSalesBaseStageCode,
} from '@lib/portal-lib/pbx-domain/portal-deal/sales/base/const/pbx-deal-sales-base-stages.const';

/**
 * Двигает ли оплата «ОП Основную» на «Оплачен». Только вперёд по лестнице
 * стадий: сделку на поставке, в успехе или отказе оплата назад не откатывает.
 * Неизвестная текущая стадия (своя стадия портала) — не трогаем. Отмена
 * оплаты стадию не двигает (решение владельца 05.12.2026).
 */
export const resolvePaymentStageMove = (
    currentStage: PbxDealSalesBaseStageCode | null,
): PbxDealSalesBaseStageCode | null => {
    if (!currentStage) return null;
    const target = PBX_DEAL_SALES_BASE_STAGE_CODE.paid;
    return getSalesBaseStageOrder(target) > getSalesBaseStageOrder(currentStage)
        ? target
        : null;
};
