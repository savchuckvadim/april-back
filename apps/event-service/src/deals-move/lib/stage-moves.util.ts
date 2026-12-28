import { IBXDeal } from '@/modules/bitrix';
import {
    resolveServiceStageCode,
    ServiceRenewalStage,
} from '@lib/portal-lib/portal/lib/service-renewal-stage.util';
import { PortalDealServiceStageCodeEnum as Stage } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { BitrixDateTime } from '@lib/shared/lib/date';

/**
 * Стадии, которыми управляет расписание. «Поставку», «Первичное обучение» и
 * «Перезаключение» ведут люди: сделки оттуда не переносим.
 */
export const SCHEDULED_STAGES = [
    Stage.new,
    Stage.in_work,
    Stage.reg_six,
    Stage.reg_three,
    Stage.reg_one,
    Stage.reg_two_weeks,
] as const satisfies readonly Stage[];

/** Сделка, которой пора на другую стадию. */
export interface StageMove {
    dealId: number;
    stage: ServiceRenewalStage;
    /** Полный номер стадии: `C18:WARM`. */
    stageId: string;
}

/**
 * Дней до конца договора по календарю портала; `null` — даты нет. Считаем
 * дни, а не часы: стадия не должна зависеть от времени запуска.
 */
export const daysUntilContractEnd = (
    contractEnd: unknown,
    today: BitrixDateTime,
): number | null => {
    const timezone = today.getPortalTimezone();
    const end = BitrixDateTime.fromBitrixField(contractEnd, timezone);
    const dayOf = (date: BitrixDateTime) =>
        date.toDayjs().tz(timezone).startOf('day');
    return end ? dayOf(end).diff(dayOf(today), 'day') : null;
};

/** Какие сделки перенести. Без даты окончания сделка остаётся на месте. */
export const planStageMoves = (
    deals: readonly IBXDeal[],
    params: {
        contractEndField: string;
        /** Номера стадий {@link SCHEDULED_STAGES} на портале. */
        stageIds: ReadonlyMap<Stage, string>;
        today: BitrixDateTime;
    },
): StageMove[] =>
    deals.flatMap(deal => {
        const daysLeft = daysUntilContractEnd(
            deal[params.contractEndField],
            params.today,
        );
        if (daysLeft === null) return [];
        const stage = resolveServiceStageCode(daysLeft);
        const stageId = params.stageIds.get(stage);
        return stageId && stageId !== deal.STAGE_ID
            ? [{ dealId: Number(deal.ID), stage, stageId }]
            : [];
    });
