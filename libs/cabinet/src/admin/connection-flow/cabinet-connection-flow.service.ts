import { Injectable, NotFoundException } from '@nestjs/common';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import { CabinetContext } from '../../domain/cabinet-context';
import { requirePortal } from '../../members/cabinet-membership.service';
import { ConnectionFlow } from './connection-flow.constants';
import { ConnectionFlowFactsReader } from './connection-flow-facts.reader';
import { connectionFlowSteps } from './connection-flow.steps';

/**
 * Мастер «Подключение портала к April» в админке: шаги по порядку с
 * состоянием и подсказкой «что сделать» — и ручная отметка сущностей.
 * Факты собирает {@link ConnectionFlowFactsReader}, шаги строятся чистыми
 * функциями.
 */
@Injectable()
export class CabinetConnectionFlowService {
    constructor(
        private readonly facts: ConnectionFlowFactsReader,
        private readonly settings: PortalAppSettingsService,
    ) {}

    async flow(ctx: CabinetContext): Promise<ConnectionFlow> {
        const { id } = requirePortal(ctx);
        const [facts] = await this.facts.read([id]);
        if (!facts) throw new NotFoundException('Портал не найден');
        const { portalId, domain, client, origin, approval } = facts.portal;
        return {
            portalId,
            domain,
            client,
            origin,
            approval,
            steps: connectionFlowSteps(facts),
        };
    }

    /**
     * «Поля и смарт-процессы установлены» — отметка сотрудника April для
     * портала, заведённого вручную. Ничего не устанавливает.
     * @throws UserInputException — у портала не указан домен
     */
    async markEntities(
        ctx: CabinetContext,
        done: boolean,
    ): Promise<ConnectionFlow> {
        const { id, domain } = requirePortal(ctx);
        // Настройки портала хранятся вместе с доменом — без него негде.
        if (!domain) {
            throw new UserInputException(
                'У портала не указан домен Битрикс24 — сначала впишите его в карточке портала',
            );
        }
        await this.settings.save(Number(id), EnumPortalAppCode.portal, {
            entitiesInstalledManually: done,
        });
        return this.flow(ctx);
    }
}
