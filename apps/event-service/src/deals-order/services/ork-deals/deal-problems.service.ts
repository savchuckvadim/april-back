import { Injectable } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import { ServiceDealsReader } from '../../../service-deals';
import { DealProblems } from '../../types/deal-warnings.type';
import { DealContractPeriodService } from './deal-contract-period.service';
import { DealGroupingService } from './deal-grouping.service';

/** Ищет ошибки в открытых сервисных сделках портала. */
@Injectable()
export class DealProblemsService {
    constructor(
        private readonly pbx: PBXService,
        private readonly grouping: DealGroupingService,
        private readonly contractPeriod: DealContractPeriodService,
    ) {}

    async find(domain: string): Promise<DealProblems> {
        const { bitrix, PortalModel: portal } = await this.pbx.init(domain);
        const deals = await new ServiceDealsReader(bitrix, portal).open();
        const repeatedMonths = (
            companyDeals: typeof deals,
            type: 'start' | 'end',
        ): string[] =>
            this.contractPeriod.getDuplicateContractMonthsByField(
                companyDeals,
                portal,
                type,
            );
        return {
            emptyFrom: this.contractPeriod.getDealsWithEmptyFrom(deals, portal),
            emptyTo: this.contractPeriod.getDealsWithEmptyTo(deals, portal),
            duplicateWarnings: Object.entries(
                this.grouping.getDealsGrouppedByComapny(deals),
            ).map(([companyId, companyDeals]) => ({
                companyId,
                duplicateStartMonths: repeatedMonths(companyDeals, 'start'),
                duplicateEndMonths: repeatedMonths(companyDeals, 'end'),
                deals: companyDeals,
            })),
        };
    }
}
