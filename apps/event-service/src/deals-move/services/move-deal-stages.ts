import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import { BitrixDateTime } from '@lib/shared/lib/date';
import {
    requireContractPeriodFields,
    requireServiceStageIds,
    ServiceDealsReader,
} from '../../service-deals';
import { sendIndependentBatch } from '../../shared/batch/strict-batch';
import { formatStageMoves } from '../lib/stage-moves-summary.util';
import { planStageMoves, SCHEDULED_STAGES } from '../lib/stage-moves.util';

/**
 * Ведёт сервисные сделки портала по сроку договора: в работе → полгода →
 * три месяца → месяц → две недели до окончания.
 */
@Injectable()
export class MoveDealStagesService {
    private readonly logger = new Logger(MoveDealStagesService.name);

    constructor(private readonly pbx: PBXService) {}

    async moveDealStages(
        domain: string,
        now: Date = new Date(),
    ): Promise<void> {
        const { bitrix, PortalModel: portal } = await this.pbx.init(domain);
        const stageIds = requireServiceStageIds(portal, SCHEDULED_STAGES);
        const deals = await new ServiceDealsReader(bitrix, portal).onStages([
            ...stageIds.values(),
        ]);
        const moves = planStageMoves(deals, {
            contractEndField: requireContractPeriodFields(portal).end,
            stageIds,
            today: BitrixDateTime.fromInstant(now, portal.getTimezone()),
        });

        const { failures } = await sendIndependentBatch(
            bitrix,
            moves.map(({ dealId, stageId }) => ({
                cmd: `${dealId}`,
                queue: () =>
                    bitrix.batch.deal.update(`${dealId}`, dealId, {
                        STAGE_ID: stageId,
                    }),
            })),
        );

        const errors = new Map(failures.map(({ cmd, text }) => [cmd, text]));
        const summary = formatStageMoves(
            domain,
            deals.length,
            moves.filter(({ dealId }) => !errors.has(`${dealId}`)),
            [...errors].map(([cmd, error]) => ({ dealId: Number(cmd), error })),
        );
        if (summary) this.logger.log(summary, { telegram: true, domain });
    }
}
