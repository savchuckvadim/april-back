import { PortalDealServiceStageCodeEnum as Stage } from '../services/types/deals/portal.deal.type';

/** Дней до конца договора меньше порога — стадия; пороги от ближнего срока. */
const RENEWAL_STAGES = [
    { lessThanDays: 14, stage: Stage.reg_two_weeks },
    { lessThanDays: 30, stage: Stage.reg_one },
    { lessThanDays: 91, stage: Stage.reg_three },
    { lessThanDays: 182, stage: Stage.reg_six },
] as const;

/** Стадии, которые выбираются по сроку договора. */
export type ServiceRenewalStage =
    | (typeof RENEWAL_STAGES)[number]['stage']
    | Stage.in_work;

/**
 * Стадия сервисной сделки по остатку срока договора. Правило одно на весь
 * проект: при поставке стадию по нему ставит konstructor, дальше сделку по
 * тем же порогам ведёт расписание event-service.
 *
 * Даты нет — «В работе»: это нейтральный вход в воронку.
 */
export const resolveServiceStageCode = (
    daysLeft: number | null,
): ServiceRenewalStage => {
    if (daysLeft === null) return Stage.in_work;
    const step = RENEWAL_STAGES.find(
        ({ lessThanDays }) => daysLeft < lessThanDays,
    );
    return step?.stage ?? Stage.in_work;
};
