import { Injectable } from '@nestjs/common';
import {
    ActiveInstall,
    LocalAppConnectionService,
    MarketplaceAuthRepository,
    MarketplaceComponentStateRepository,
    MarketplaceComponentType,
    MarketplaceProduct,
    placementComponentCode,
    WidgetCatalogService,
} from '@lib/marketplace-core';
import { PortalKeysService } from '@lib/portal-lib/store/keys/portal-keys.service';
import { isBitrixWebhookKey } from '@lib/portal-lib/store/keys/portal-webhook-key.util';
import { CabinetContext } from '../../domain/cabinet-context';
import { CabinetMemberView } from '../../members/cabinet-member.view';
import { requirePortal } from '../../members/cabinet-membership.service';
import { CabinetAuthModeService } from '../auth-mode/cabinet-auth-mode.service';
import { CabinetAdminService } from '../cabinet-admin.service';
import { ConnectionFlowFacts, EntitiesFacts } from './connection-flow.facts';

type InstallComponent = Awaited<
    ReturnType<MarketplaceComponentStateRepository['findComponents']>
>[number];

/**
 * Собирает факты для мастера подключения портала из уже существующих
 * сервисов: ключи портала, подключение локального приложения, карточка
 * кабинета, установка и её компоненты, каталог виджетов, режим
 * авторизации. Только чтение, без вызовов Битрикс24.
 */
@Injectable()
export class ConnectionFlowFactsReader {
    constructor(
        private readonly keys: PortalKeysService,
        private readonly connection: LocalAppConnectionService,
        private readonly cabinet: CabinetAdminService,
        private readonly installs: MarketplaceAuthRepository,
        private readonly components: MarketplaceComponentStateRepository,
        private readonly widgets: WidgetCatalogService,
        private readonly authMode: CabinetAuthModeService,
    ) {}

    async read(ctx: CabinetContext): Promise<ConnectionFlowFacts> {
        const portal = requirePortal(ctx);
        const ref = { domain: portal.domain, memberId: portal.memberId };
        const portalId = Number(portal.id);
        const [nestKey, connection, card, install, authMode] =
            await Promise.all([
                this.keys.get(portalId, 'nestKey'),
                this.connection.status(ref),
                this.cabinet.portalCard(ctx),
                this.installs.findActiveInstall(
                    portal.memberId
                        ? { memberId: portal.memberId }
                        : { domain: portal.domain ?? undefined },
                ),
                this.authMode.state({ ...ref, portalId }),
            ]);
        const [components, desired] = await Promise.all([
            install
                ? this.components.findComponents({ installId: install.id })
                : Promise.resolve([]),
            this.widgets.desiredBindingsForWidgets(card.app.widgets),
        ]);
        const uninstalledAt = card.app.uninstalledAt
            ? new Date(card.app.uninstalledAt)
            : null;

        return {
            webhook: {
                set: Boolean(nestKey),
                looksLikeWebhook: isBitrixWebhookKey(nestKey),
            },
            appKeys: {
                set: connection.keys.set,
                updatedAt: connection.keys.updatedAt,
            },
            install: {
                active: connection.install.installed,
                installedAt: connection.install.installedAt,
                uninstalledAt,
                lastRefresh: connection.lastRefresh,
            },
            organization: {
                name: card.organization,
                ownerName: ownerName(card.members),
            },
            widgets: {
                selected: card.app.widgets.length,
                expected: desired.map(item =>
                    placementComponentCode(item.place, item.widget.code),
                ),
                installed: components
                    .filter(
                        item =>
                            item.component_type ===
                                (MarketplaceComponentType.PLACEMENT as string) &&
                            item.status === 'installed',
                    )
                    .map(item => item.component_code),
            },
            entities: entitiesOf(install, components, uninstalledAt !== null),
            authMode,
        };
    }
}

/** «Фамилия Имя» действующего владельца; нет имени — email. */
function ownerName(members: readonly CabinetMemberView[]): string | null {
    const owner = members.find(
        member => member.role === 'owner' && !member.revoked,
    );
    if (!owner) return null;
    const name = [owner.lastName, owner.firstName]
        .filter(Boolean)
        .join(' ')
        .trim();
    return name || owner.email || 'без имени';
}

/**
 * Сущности отдела продаж — по тем же правилам, что readiness-гейт роутера:
 * портал без установки или старого мира (не marketplace, без статуса
 * одобрения) — сущности ставились по-старому.
 */
function entitiesOf(
    install: ActiveInstall | null,
    components: readonly InstallComponent[],
    uninstalled: boolean,
): EntitiesFacts {
    if (!install) {
        return uninstalled ? { kind: 'uninstalled' } : { kind: 'legacy' };
    }
    const portal = install.portals;
    if (portal.source !== 'marketplace' || portal.approval_status === null) {
        return { kind: 'legacy' };
    }
    if (portal.approval_status === 'blocked') return { kind: 'blocked' };
    const aggregate = components.find(
        item =>
            item.component_type ===
                (MarketplaceComponentType.PBX_ENTITIES as string) &&
            item.product_code === (MarketplaceProduct.SALES as string) &&
            item.component_code === '',
    );
    return {
        kind: 'component',
        status: aggregate?.status ?? null,
        reasonCode: aggregate?.reason_code ?? null,
    };
}
