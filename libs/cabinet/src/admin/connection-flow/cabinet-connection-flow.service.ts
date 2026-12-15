import { Injectable } from '@nestjs/common';
import { CabinetContext } from '../../domain/cabinet-context';
import { requirePortal } from '../../members/cabinet-membership.service';
import { ConnectionFlow } from './connection-flow.constants';
import { ConnectionFlowFactsReader } from './connection-flow-facts.reader';
import {
    authModeStep,
    entitiesStep,
    widgetsStep,
} from './connection-flow-app.steps';
import {
    appKeysStep,
    installStep,
    organizationStep,
    webhookStep,
} from './connection-flow-portal.steps';

/**
 * Мастер «Подключение портала к April» в админке: шаги по порядку с
 * состоянием и подсказкой «что сделать». Только чтение — факты собирает
 * {@link ConnectionFlowFactsReader}, шаги строятся чистыми функциями.
 */
@Injectable()
export class CabinetConnectionFlowService {
    constructor(private readonly facts: ConnectionFlowFactsReader) {}

    async flow(ctx: CabinetContext): Promise<ConnectionFlow> {
        const portal = requirePortal(ctx);
        const facts = await this.facts.read(ctx);
        const installActive = facts.install.active;
        return {
            portalId: Number(portal.id),
            domain: portal.domain,
            steps: [
                webhookStep(facts.webhook),
                appKeysStep(facts.appKeys),
                installStep(facts.install),
                organizationStep(facts.organization),
                widgetsStep(facts.widgets, installActive),
                entitiesStep(facts.entities),
                authModeStep(facts.authMode, installActive),
            ],
        };
    }
}
