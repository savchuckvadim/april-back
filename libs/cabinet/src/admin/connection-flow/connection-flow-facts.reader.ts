import { Injectable } from '@nestjs/common';
import {
    LocalAppConnectionService,
    MarketplaceComponentStateRepository,
    MarketplaceComponentType,
    WidgetCatalogService,
} from '@lib/marketplace-core';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import { PortalKeysService } from '@lib/portal-lib/store/keys/portal-keys.service';
import { CabinetMembershipRepository } from '../../persistence/cabinet-membership.repository';
import { CabinetPortalRepository } from '../../persistence/cabinet-portal.repository';
import { toConnectionFlowFacts } from './connection-flow-facts.builder';
import { ConnectionFlowFacts } from './connection-flow.facts';

/** Компоненты установки, по которым считаются шаги. */
const STEP_COMPONENTS = [
    MarketplaceComponentType.PLACEMENT,
    MarketplaceComponentType.PBX_ENTITIES,
] as const;

/**
 * Читает базу для шагов подключения — одного портала (карточка) или всех
 * (доска). Число запросов не зависит от числа порталов: каждая таблица
 * читается один раз и только нужными колонками. Раскладку строк по фактам
 * делает чистая функция {@link toConnectionFlowFacts}. Только чтение, без
 * вызовов Битрикс24.
 */
@Injectable()
export class ConnectionFlowFactsReader {
    constructor(
        private readonly portals: CabinetPortalRepository,
        private readonly memberships: CabinetMembershipRepository,
        private readonly keys: PortalKeysService,
        private readonly localApp: LocalAppConnectionService,
        private readonly components: MarketplaceComponentStateRepository,
        private readonly settings: PortalAppSettingsService,
        private readonly widgets: WidgetCatalogService,
    ) {}

    /** Факты указанных порталов (не указаны — всех), по возрастанию id. */
    async read(portalIds?: readonly bigint[]): Promise<ConnectionFlowFacts[]> {
        const portals = await this.portals.listConnectionPortals(portalIds);
        if (!portals.length) return [];
        const ids = portals.map(portal => portal.id);
        const [installs, members, nestKeys, apps, settings, catalog] =
            await Promise.all([
                this.portals.listAppInstalls(ids),
                this.memberships.listActiveByPortals(ids),
                this.keys.nestKeysOf(ids.map(Number)),
                this.localApp.summaries(
                    portals.map(portal => ({
                        domain: portal.domain,
                        memberId: portal.member_id,
                    })),
                ),
                this.settings.resolveManyWithStored(
                    portals.map(portal => portal.domain),
                    EnumPortalAppCode.portal,
                ),
                this.widgets.catalog(),
            ]);
        const components = groupBy(
            await this.components.findComponentsOfInstalls(
                installs.map(install => install.id),
                STEP_COMPONENTS,
            ),
            component => component.marketplace_install_id,
        );
        const installByPortal = new Map(
            installs.map(install => [install.portal_id, install]),
        );
        const membersByPortal = groupBy(members, member => member.portalId);

        return portals.map((portal, index) => {
            const install = installByPortal.get(portal.id) ?? null;
            return toConnectionFlowFacts(
                {
                    portal,
                    install,
                    components: (install && components.get(install.id)) ?? [],
                    members: membersByPortal.get(portal.id) ?? [],
                    nestKey: nestKeys.get(Number(portal.id)) ?? null,
                    app: apps[index],
                    settings: settings[index],
                },
                catalog,
            );
        });
    }
}

function groupBy<Row, Key>(
    rows: readonly Row[],
    keyOf: (row: Row) => Key,
): Map<Key, Row[]> {
    const groups = new Map<Key, Row[]>();
    for (const row of rows) {
        const key = keyOf(row);
        const group = groups.get(key);
        if (group) group.push(row);
        else groups.set(key, [row]);
    }
    return groups;
}
