import {
    desiredBindingsOf,
    InstallComponentState,
    LocalAppSummary,
    MARKETPLACE_INSTALL_STATUS,
    MarketplaceComponentType,
    placementComponentCode,
    PORTAL_APPROVAL_STATUS,
    PORTAL_SOURCE,
    WidgetCatalogItem,
} from '@lib/marketplace-core';
import {
    AppPartCode,
    AppWidgetCode,
    EnumPortalAppCode,
    parseAppPartCodes,
    parseAppWidgetCodes,
    PortalAppSettingsResolved,
} from '@lib/portal-lib/store/app-settings';
import { isBitrixWebhookKey } from '@lib/portal-lib/store/keys/portal-webhook-key.util';
import { isUsablePassword } from '../../infrastructure/password-hasher';
import { isEmailVerified } from '../../members/cabinet-member.view';
import { ActiveMemberRow } from '../../persistence/cabinet-membership.repository';
import {
    ConnectionInstallRow,
    ConnectionPortalRow,
} from '../../persistence/cabinet-portal.repository';
import { authModeStateOf } from '../auth-mode/auth-mode-state';
import { personName } from '../cabinet-organization.view';
import {
    ConnectionApproval,
    ConnectionOrigin,
} from './connection-flow.constants';
import {
    ChosenWidgetFacts,
    ConnectionFlowFacts,
    ConnectionPortalFacts,
    EntitiesFacts,
    InstallFacts,
    OwnerFacts,
} from './connection-flow.facts';

/** Всё, что прочитано из базы об одном портале. */
export interface ConnectionFlowSources {
    portal: ConnectionPortalRow;
    /** Установка приложения April, в том числе удалённая. */
    install: ConnectionInstallRow | null;
    /** Компоненты этой установки. */
    components: readonly InstallComponentState[];
    /** Действующие участники кабинета, без заявок. */
    members: readonly ActiveMemberRow[];
    /** Вебхук бэкенда, расшифрованный. */
    nestKey: string | null;
    app: LocalAppSummary;
    settings: PortalAppSettingsResolved<EnumPortalAppCode.portal>;
}

/** Строки базы → факты для шагов подключения. Чистая функция. */
export function toConnectionFlowFacts(
    sources: ConnectionFlowSources,
    catalog: readonly WidgetCatalogItem[],
): ConnectionFlowFacts {
    const { portal, members, nestKey, app, settings } = sources;
    const install = installFactsOf(sources.install, app);
    // Компоненты удалённой установки — история, на портале их уже нет.
    const components = install.active ? sources.components : [];
    const owner = members.find(member => member.role === 'owner');
    const widgetCodes = parseAppWidgetCodes(settings.values.appWidgets);
    const installed = installedPlacementsOf(components);
    const entitiesOfPart = (part: AppPartCode): EntitiesFacts =>
        entitiesOf(
            portal,
            install.active,
            components,
            settings.values.entitiesInstalledManually,
            part,
        );
    const entitiesByPart = {
        sales: entitiesOfPart('sales'),
        service: entitiesOfPart('service'),
    };
    return {
        portal: portalFactsOf(portal),
        owner: owner ? ownerFactsOf(owner) : null,
        webhook: {
            set: Boolean(nestKey),
            looksLikeWebhook: isBitrixWebhookKey(nestKey),
        },
        appKeys: app.keys,
        install,
        employees: {
            total: members.length,
            unlinked: members.filter(member => !member.bitrixUserId).length,
            besidesOwner: members.some(member => member.role !== 'owner'),
        },
        widgets: {
            selected: widgetCodes.length,
            expected: expectedPlacementsOf(catalog, widgetCodes),
            installed,
        },
        chosenWidgets: chosenWidgetsOf(catalog, widgetCodes, installed),
        enabledParts: parseAppPartCodes(settings.values.enabledParts),
        entities: entitiesByPart.sales,
        entitiesByPart,
        authMode: authModeStateOf(settings),
    };
}

function portalFactsOf(portal: ConnectionPortalRow): ConnectionPortalFacts {
    return {
        portalId: Number(portal.id),
        domain: portal.domain,
        client: portal.clients
            ? { id: Number(portal.clients.id), name: portal.clients.name }
            : null,
        origin: connectionOriginOf(portal.source),
        approval: connectionApprovalOf(portal.approval_status),
        updatedAt: portal.updated_at,
    };
}

function ownerFactsOf({ user, bitrixUserId }: ActiveMemberRow): OwnerFacts {
    return {
        name: personName(user),
        email: user.email,
        emailVerified: isEmailVerified(user),
        hasPassword: isUsablePassword(user.password),
        linked: Boolean(bitrixUserId),
    };
}

export function connectionOriginOf(source: string): ConnectionOrigin {
    return source === PORTAL_SOURCE.MARKETPLACE ? 'self_installed' : 'manual';
}

/** Незнакомый статус — «ждёт решения»: пропустить портал хуже, чем спросить. */
export function connectionApprovalOf(
    status: string | null,
): ConnectionApproval {
    switch (status) {
        case null:
            return 'not_required';
        case PORTAL_APPROVAL_STATUS.APPROVED:
            return 'approved';
        case PORTAL_APPROVAL_STATUS.BLOCKED:
            return 'blocked';
        default:
            return 'pending';
    }
}

function installFactsOf(
    install: ConnectionInstallRow | null,
    app: LocalAppSummary,
): InstallFacts {
    return {
        active: install !== null && install.uninstalled_at === null,
        installedAt: install?.installed_at ?? null,
        uninstalledAt: install?.uninstalled_at ?? null,
        failure:
            install?.install_status === MARKETPLACE_INSTALL_STATUS.ERROR
                ? { step: install.error_step }
                : null,
        lastRefresh: app.lastRefresh,
    };
}

/** Пары «место:виджет», которые должны стоять у выбранных виджетов. */
function expectedPlacementsOf(
    catalog: readonly WidgetCatalogItem[],
    codes: readonly AppWidgetCode[],
): string[] {
    return desiredBindingsOf(catalog, codes).map(item =>
        placementComponentCode(item.place, item.widget.code),
    );
}

/** Пары «место:виджет», которые стоят по журналу установки. */
function installedPlacementsOf(
    components: readonly InstallComponentState[],
): string[] {
    return components
        .filter(
            item =>
                item.component_type ===
                    (MarketplaceComponentType.PLACEMENT as string) &&
                item.status === 'installed',
        )
        .map(item => item.component_code);
}

function chosenWidgetsOf(
    catalog: readonly WidgetCatalogItem[],
    codes: readonly AppWidgetCode[],
    installed: readonly string[],
): ChosenWidgetFacts[] {
    const standing = new Set(installed);
    return codes.map(code => {
        const places = expectedPlacementsOf(catalog, [code]);
        return {
            code,
            expected: places.length,
            standing: places.filter(place => standing.has(place)).length,
        };
    });
}

/**
 * Сущности части — по тем же правилам, что readiness-гейт роутера:
 * портал, заведённый вручную (не из установки или без статуса допуска),
 * получал сущности мимо установки приложения — его шаг решает отметка.
 */
function entitiesOf(
    portal: ConnectionPortalRow,
    installActive: boolean,
    components: readonly InstallComponentState[],
    marked: boolean,
    part: AppPartCode,
): EntitiesFacts {
    if (
        connectionOriginOf(portal.source) === 'manual' ||
        portal.approval_status === null
    ) {
        return { kind: 'legacy', marked };
    }
    if (portal.approval_status === PORTAL_APPROVAL_STATUS.BLOCKED) {
        return { kind: 'blocked' };
    }
    if (!installActive) return { kind: 'not_installed' };
    const aggregate = components.find(
        item =>
            item.component_type ===
                (MarketplaceComponentType.PBX_ENTITIES as string) &&
            // Код продукта в журнале — код части приложения.
            item.product_code === part &&
            item.component_code === '',
    );
    return {
        kind: 'component',
        status: aggregate?.status ?? null,
        reasonCode: aggregate?.reason_code ?? null,
    };
}
