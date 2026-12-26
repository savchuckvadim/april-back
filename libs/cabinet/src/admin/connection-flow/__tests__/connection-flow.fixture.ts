import { ConfigService } from '@nestjs/config';
import {
    InstallComponentState,
    LocalAppConnectionService,
    MarketplaceComponentStateRepository,
    MarketplaceComponentType,
    MarketplaceProduct,
    WidgetCatalogService,
} from '@lib/marketplace-core';
import {
    EnumPortalAppCode,
    getPortalAppDefaults,
    PortalAppSettingsResolved,
    PortalAppSettingsService,
    PortalAppSettingsValues,
} from '@lib/portal-lib/store/app-settings';
import { PortalKeysService } from '@lib/portal-lib/store/keys/portal-keys.service';
import { envOnlyReader } from '@lib/vendor-settings';
import {
    ActiveMemberRow,
    CabinetMembershipRepository,
} from '../../../persistence/cabinet-membership.repository';
import {
    CabinetPortalRepository,
    ConnectionInstallRow,
    ConnectionPortalRow,
} from '../../../persistence/cabinet-portal.repository';
import { ConnectionFlowSources } from '../connection-flow-facts.builder';
import { ConnectionFlowFactsReader } from '../connection-flow-facts.reader';

export const DAY = new Date('2026-12-12T11:30:00Z');
export const PORTAL_ID = 12n;

export const portalRow = (
    patch: Partial<ConnectionPortalRow> = {},
): ConnectionPortalRow => ({
    id: PORTAL_ID,
    domain: 'company.bitrix24.ru',
    member_id: 'member-1',
    source: 'marketplace',
    approval_status: 'approved',
    updated_at: DAY,
    clients: { id: 5n, name: 'ООО Ромашка' },
    ...patch,
});

export const installRow = (
    patch: Partial<ConnectionInstallRow> = {},
): ConnectionInstallRow => ({
    id: 'install-1',
    portal_id: PORTAL_ID,
    install_status: 'installed',
    error_step: null,
    installed_at: DAY,
    uninstalled_at: null,
    ...patch,
});

export const component = (
    type: MarketplaceComponentType,
    code: string,
    status = 'installed',
    reasonCode: string | null = null,
): InstallComponentState => ({
    marketplace_install_id: 'install-1',
    product_code: MarketplaceProduct.SALES,
    component_type: type,
    component_code: code,
    status,
    reason_code: reasonCode,
});

export const member = (
    role: string,
    patch: Partial<ActiveMemberRow> = {},
): ActiveMemberRow => ({
    portalId: PORTAL_ID,
    role,
    bitrixUserId: '7',
    user: {
        id: 1n,
        name: 'Анна',
        surname: 'Петрова',
        email: 'anna@example.ru',
        email_verified_at: DAY,
        password: '$2b$12$hash',
    },
    ...patch,
});

/** Владелец, который письмо ещё не открыл: ни пароля, ни подтверждения. */
export const invitedOwner = (): ActiveMemberRow =>
    member('owner', {
        user: {
            ...member('owner').user,
            email_verified_at: null,
            password: '!unusable!x',
        },
    });

type PortalSettings = PortalAppSettingsValues<EnumPortalAppCode.portal>;

/** Настройки портала: умолчания кода, перекрытые сохранёнными. */
export const settingsOf = (
    stored: Partial<PortalSettings> = {},
): PortalAppSettingsResolved<EnumPortalAppCode.portal> => ({
    values: { ...getPortalAppDefaults(EnumPortalAppCode.portal), ...stored },
    storedKeys: Object.keys(stored),
});

/** Полностью подключённый портал; patch меняет отдельные источники. */
export const connectedPortal = (
    patch: Partial<ConnectionFlowSources> = {},
): ConnectionFlowSources => ({
    portal: portalRow(),
    install: installRow(),
    components: [
        component(MarketplaceComponentType.PLACEMENT, 'LEFT_MENU:report-sales'),
        component(MarketplaceComponentType.PBX_ENTITIES, ''),
    ],
    members: [member('owner'), member('member')],
    nestKey: 'rest/1/abcdef123',
    app: {
        keys: { set: true, updatedAt: DAY },
        lastRefresh: { at: DAY, ok: true },
    },
    settings: settingsOf({ appWidgets: 'report-sales', bitrixAuthMode: 'app' }),
    ...patch,
});

/** Портал, который только что завели в админке: ничего ещё не сделано. */
export const freshPortal = (
    portal: Partial<ConnectionPortalRow> = {},
): ConnectionFlowSources => ({
    portal: portalRow({
        source: 'legacy',
        approval_status: null,
        member_id: null,
        clients: null,
        ...portal,
    }),
    install: null,
    components: [],
    members: [],
    nestKey: null,
    app: { keys: { set: false, updatedAt: null }, lastRefresh: null },
    settings: settingsOf(),
});

/** Каталог виджетов: умолчания кода + настройки из админки. */
export const widgetCatalog = (
    settings: Record<string, string> = {},
): WidgetCatalogService =>
    new WidgetCatalogService(
        { get: jest.fn() } as unknown as ConfigService,
        envOnlyReader(key => settings[key]),
    );

/**
 * Читатель фактов поверх «базы» из перечисленных порталов. Заглушки
 * отвечают на пакетные запросы, как настоящие репозитории; счётчики вызовов
 * — в `calls`.
 */
export function readerOf(
    worlds: readonly ConnectionFlowSources[],
    widgets = widgetCatalog(),
) {
    const byId = (ids?: readonly bigint[]) =>
        worlds.filter(world => !ids || ids.includes(world.portal.id));
    const worldOf = (domain: string | null): ConnectionFlowSources => {
        const world = worlds.find(item => item.portal.domain === domain);
        if (!world) throw new Error(`Нет портала ${domain}`);
        return world;
    };
    const calls = {
        listConnectionPortals: jest.fn((ids?: readonly bigint[]) =>
            Promise.resolve(byId(ids).map(world => world.portal)),
        ),
        listAppInstalls: jest.fn((ids: readonly bigint[]) =>
            Promise.resolve(byId(ids).flatMap(world => world.install ?? [])),
        ),
        listActiveByPortals: jest.fn((ids: readonly bigint[]) =>
            Promise.resolve(byId(ids).flatMap(world => world.members)),
        ),
        nestKeysOf: jest.fn((ids: readonly number[]) =>
            Promise.resolve(
                new Map(
                    byId(ids.map(id => BigInt(id))).map(world => [
                        Number(world.portal.id),
                        world.nestKey,
                    ]),
                ),
            ),
        ),
        summaries: jest.fn((refs: readonly { domain: string | null }[]) =>
            Promise.resolve(refs.map(ref => worldOf(ref.domain).app)),
        ),
        findComponentsOfInstalls: jest.fn((ids: readonly string[]) =>
            Promise.resolve(
                worlds
                    .flatMap(world => world.components)
                    .filter(item => ids.includes(item.marketplace_install_id)),
            ),
        ),
        resolveManyWithStored: jest.fn((domains: readonly (string | null)[]) =>
            Promise.resolve(domains.map(domain => worldOf(domain).settings)),
        ),
    };
    const reader = new ConnectionFlowFactsReader(
        calls as unknown as CabinetPortalRepository,
        calls as unknown as CabinetMembershipRepository,
        calls as unknown as PortalKeysService,
        calls as unknown as LocalAppConnectionService,
        calls as unknown as MarketplaceComponentStateRepository,
        calls as unknown as PortalAppSettingsService,
        widgets,
    );
    return { reader, calls };
}
