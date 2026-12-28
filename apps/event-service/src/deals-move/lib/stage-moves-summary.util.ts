import { crmCardUrl } from '@lib/bitrix/consts/timeline.consts';
import { ServiceRenewalStage } from '@lib/portal-lib/portal/lib/service-renewal-stage.util';
import { PortalDealServiceStageCodeEnum as Stage } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { summarySection } from '../../shared/telegram/summary-section.util';
import { StageMove } from './stage-moves.util';

const STAGE_TITLES: Record<ServiceRenewalStage, string> = {
    [Stage.in_work]: 'В работе',
    [Stage.reg_six]: 'Полгода до конца договора',
    [Stage.reg_three]: '3 месяца до конца договора',
    [Stage.reg_one]: 'Месяц до конца договора',
    [Stage.reg_two_weeks]: '2 недели до конца договора',
};

/** Сделка, которую Битрикс не дал перенести. */
export interface FailedMove {
    dealId: number;
    error: string;
}

/** Сводка переноса для Telegram; `null` — ничего не менялось. */
export const formatStageMoves = (
    domain: string,
    checked: number,
    moved: readonly StageMove[],
    failed: readonly FailedMove[],
): string | null => {
    if (!moved.length && !failed.length) return null;
    const url = (dealId: number): string => crmCardUrl(domain, 'deal', dealId);
    const stages = Object.keys(STAGE_TITLES) as ServiceRenewalStage[];
    return [
        `🔀 Сервисные сделки по стадиям: ${domain}`,
        `Перенесено ${moved.length} из ${checked}`,
        ...stages.flatMap(stage =>
            summarySection(
                STAGE_TITLES[stage],
                moved
                    .filter(move => move.stage === stage)
                    .map(({ dealId }) => url(dealId)),
            ),
        ),
        ...summarySection(
            '⚠️ Не перенесены',
            failed.map(({ dealId, error }) => `${url(dealId)} — ${error}`),
        ),
    ].join('\n');
};
