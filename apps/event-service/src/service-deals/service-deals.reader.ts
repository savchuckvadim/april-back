import { BitrixService, IBXDeal } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { requireContractPeriodFields } from './contract-period.util';
import { requireServiceFunnel } from './service-funnel.util';

/** Сделки воронки «Сервис» вместе с датами договора. */
export class ServiceDealsReader {
    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
    ) {}

    /** Открытые сделки; указан номер — только эта. */
    open(dealId?: number): Promise<IBXDeal[]> {
        return this.load({ CLOSED: 'N' }, dealId);
    }

    /** Сделки на перечисленных стадиях; указан номер — только эта. */
    onStages(stageIds: readonly string[], dealId?: number): Promise<IBXDeal[]> {
        return this.load({ '@STAGE_ID': [...stageIds] }, dealId);
    }

    private load(
        filter: Partial<IBXDeal>,
        dealId?: number,
    ): Promise<IBXDeal[]> {
        const { start, end } = requireContractPeriodFields(this.portal);
        return this.bitrix.deal.all(
            {
                CATEGORY_ID: requireServiceFunnel(this.portal).bitrixId,
                ...filter,
                ...(dealId ? { ID: dealId } : {}),
            },
            [
                'ID',
                'TITLE',
                'COMPANY_ID',
                'ASSIGNED_BY_ID',
                'CATEGORY_ID',
                'STAGE_ID',
                'CLOSED',
                start,
                end,
            ],
        );
    }
}
