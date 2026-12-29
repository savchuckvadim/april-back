import { Logger } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { UserNameResolver } from '../../shared/lead-request/user-name.resolver';
import {
    buildTmcBusyNote,
    findTmcBusyDeals,
    TMC_COLD_START_DECISION,
    TMC_NOT_INSTALLED_NOTE,
} from '../lib/tmc-cold-mode';
import { ColdAddressedXoV2Service } from '../../cold-hook-v2/services/addressed-xo/cold-addressed-xo.service';
import type { ColdAddressedXoPlan } from '../../cold-hook-v2/services/addressed-xo/cold-addressed-xo.service';
import { ColdPortalDealModel } from '../../cold-hook-v2/services/enities/deal/cold-portal-deal.model';
import {
    ColdCloseResult,
    ColdRelationsCloserV2Service,
} from '../../cold-hook-v2/services/relations/cold-relations-closer.service';
import { ColdRelations } from '../../cold-hook-v2/services/relations/cold-relations.types';
import { ResolvedColdTarget } from '../../cold-hook-v2/services/target/cold-target.types';

export type TmcColdVerdict =
    | { kind: 'skipped'; note: string }
    | {
          kind: 'start';
          closed: ColdCloseResult;
          addressed: ColdAddressedXoPlan;
      };

/**
 * Фаза чтения обзвона ТМЦ: можно ли его ставить, закрытие старых хвостов и
 * контакты клиента. Не `@Injectable` — живёт одно окно, рядом с инстансом
 * Bitrix своего домена.
 */
export class TmcColdStep {
    private readonly logger = new Logger(TmcColdStep.name);

    constructor(
        private readonly domain: string,
        private readonly portal: PortalModel,
        private readonly bitrix: BitrixService,
        private readonly userNames: UserNameResolver,
        private readonly closer: ColdRelationsCloserV2Service,
        private readonly addressedXo: ColdAddressedXoV2Service,
    ) {}

    async prepare(
        target: ResolvedColdTarget,
        relations: ColdRelations,
    ): Promise<TmcColdVerdict> {
        const tmc = new ColdPortalDealModel(this.portal).getTargetStageBitrixId(
            PbxDealCategoryCodeEnum.tmc_base,
        );
        if (!tmc) {
            this.logger.warn(
                `[обзвон ТМЦ] hook=${target.hookKey}: воронка ТМЦ не настроена — обзвон не поставлен`,
            );
            return { kind: 'skipped', note: TMC_NOT_INSTALLED_NOTE };
        }
        const busy = findTmcBusyDeals({
            force: target.hook.force,
            responsibleId: Number(target.hook.responsible),
            deals: relations.deals,
            openBaseDeals: relations.openBaseDeals,
            tmc,
        });
        if (busy.length) {
            this.logger.log(
                `[обзвон ТМЦ] hook=${target.hookKey}: клиент в работе ` +
                    `(${busy.map(deal => `#${deal.dealId}`).join(', ')}) — обзвон не поставлен`,
            );
            const names = await this.userNames.resolve(
                this.domain,
                this.bitrix,
                busy.map(deal => deal.responsibleId).filter(id => id > 0),
            );
            return {
                kind: 'skipped',
                note: buildTmcBusyNote({
                    domain: this.domain,
                    deals: busy,
                    names,
                }),
            };
        }
        // Без входной сделки: закрытую в отказ «ОП Основная» closer вернул бы
        // в работу, а обзвон ТМЦ сделок отдела продаж не касается.
        const closed = await this.closer.close(
            { ...target, entryDeal: null },
            relations,
            TMC_COLD_START_DECISION,
        );
        const { contactIds } = await this.addressedXo.load(
            target,
            relations,
            null,
        );
        return {
            kind: 'start',
            closed,
            // Лиды не переназначаем: принять лид — работа отдела продаж.
            addressed: { leads: [], contactIds },
        };
    }
}
