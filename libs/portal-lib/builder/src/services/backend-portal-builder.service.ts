import { Injectable, NotFoundException } from '@nestjs/common';
import { IPortal } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { PortalKeysService } from '@lib/portal-lib/store/keys/portal-keys.service';
import { PortalAggregateRepository } from '../repositories/portal-aggregate.repository';
import { PortalAggregate } from '../repositories/portal-aggregate.types';
import { buildPortalParts } from '../mappers/build-portal-parts';
import { firstOrNull, firstSales } from '../mappers/pbx-entity.mapper';
import { mapPortalMeasure, mapPresetRq } from '../mappers/portal-parts.mapper';
import { toNumber } from '../mappers/laravel-serialize.util';

/**
 * Локальная сборка backend-модели IPortal — замена слепку Laravel
 * (PortalService.getPortalByDomain). Какой из двух берут серверы, решает
 * настройка портала `portal_source` (PBXService).
 *
 * Ключи:
 * - `key` — расшифрованный nestKey (вебхук портала в Nest);
 * - `C_REST_WEB_HOOK_URL` — тот же вебхук. В одноимённой колонке лежит шифр
 *   Laravel, прочитать его Nest не может, а поле читает клиент структуры
 *   компании (libs/bx-department) — ему нужен рабочий вебхук;
 * - `C_REST_CLIENT_ID` и `C_REST_CLIENT_SECRET` — тоже шифр Laravel и никем не
 *   используются: пустые.
 */
@Injectable()
export class BackendPortalBuilderService {
    constructor(
        private readonly repository: PortalAggregateRepository,
        private readonly portalKeys: PortalKeysService,
    ) {}

    async buildByDomain(domain: string): Promise<IPortal> {
        return this.build(await this.repository.findByDomain(domain));
    }

    async buildById(id: number): Promise<IPortal> {
        return this.build(await this.repository.findById(id));
    }

    private async build(aggregate: PortalAggregate | null): Promise<IPortal> {
        if (!aggregate) {
            throw new NotFoundException('portal does not exist!');
        }

        const { portal } = aggregate;
        const id = toNumber(portal.id);
        const key = ((await this.portalKeys.get(id, 'nestKey')) ?? '').trim();
        const parts = buildPortalParts(aggregate);

        return {
            id,
            domain: portal.domain ?? '',
            key,
            apiKey: '',
            C_REST_WEB_HOOK_URL: key,
            C_REST_CLIENT_SECRET: '',
            C_REST_CLIENT_ID: '',
            createdAt: portal.created_at ?? undefined,
            updatedAt: portal.updated_at ?? undefined,
            lists: parts.lists,
            bitrixLists: parts.lists,
            departament: firstSales(parts.departaments) ?? undefined,
            departaments: parts.departaments,
            smarts: parts.smarts,
            deals: parts.deals,
            rpas: parts.rpas,
            company: firstOrNull(parts.companies) ?? undefined,
            contact: firstOrNull(parts.contacts) ?? undefined,
            lead: firstOrNull(parts.leads) ?? undefined,
            bx_rq: portal.bxRqs.map(mapPresetRq),
            measures: portal.portal_measure.map(mapPortalMeasure),
            bitrixCallingTasksGroup:
                firstSales(parts.callingGroups) ?? undefined,
            callingGroups: parts.callingGroups,
        };
    }
}
