import { ConfigService } from '@nestjs/config';
import {
    LocalAppConnection,
    LocalAppConnectionService,
    MarketplaceAuthRepository,
    MarketplaceComponentStateRepository,
    WidgetCatalogService,
} from '@lib/marketplace-core';
import { PortalKeysService } from '@lib/portal-lib/store/keys/portal-keys.service';
import { envOnlyReader } from '@lib/vendor-settings';
import { CabinetContext } from '../../../domain/cabinet-context';
import { CabinetAuthModeService } from '../../auth-mode/cabinet-auth-mode.service';
import {
    CabinetAdminPortalCard,
    CabinetAdminService,
} from '../../cabinet-admin.service';
import { CabinetConnectionFlowService } from '../cabinet-connection-flow.service';
import { CONNECTION_FLOW_STEPS } from '../connection-flow.constants';
import { ConnectionFlowFactsReader } from '../connection-flow-facts.reader';

const CTX = {
    subject: { kind: 'platform', login: 'admin' },
    portal: {
        id: BigInt(12),
        domain: 'company.bitrix24.ru',
        memberId: 'member-1',
        clientId: BigInt(5),
        approvalStatus: 'approved',
    },
    level: 'platform',
    membership: null,
} as unknown as CabinetContext;

const DAY = new Date('2026-12-12T11:30:00Z');

/** Подключение локального приложения: ключи, установка, токен. */
const connectionOf = (patch: {
    keys?: boolean;
    installed?: boolean;
    refreshOk?: boolean | null;
}): LocalAppConnection =>
    ({
        keys: {
            set: patch.keys ?? true,
            clientId: 'local.x.1',
            updatedAt: DAY,
        },
        install: {
            installed: patch.installed ?? true,
            status: 'installed',
            installedAt: DAY,
            tokenExpiresAt: null,
        },
        // null — токен ещё не обновлялся; по умолчанию — обновился успешно.
        lastRefresh:
            patch.refreshOk === null
                ? null
                : { at: DAY, ok: patch.refreshOk ?? true, error: null },
    }) as LocalAppConnection;

/** Карточка «Кабинет»: организация, владелец, виджеты. */
const cardOf = (patch: {
    organization?: string | null;
    owner?: boolean;
    widgets?: string[];
    uninstalledAt?: string | null;
}): CabinetAdminPortalCard =>
    ({
        organization:
            patch.organization === undefined
                ? 'ООО Ромашка'
                : patch.organization,
        app: {
            widgets: patch.widgets ?? ['report-sales'],
            uninstalledAt: patch.uninstalledAt ?? null,
        },
        members:
            patch.owner === false
                ? []
                : [
                      {
                          role: 'owner',
                          revoked: false,
                          firstName: 'Анна',
                          lastName: 'Петрова',
                          email: 'anna@example.ru',
                      },
                  ],
    }) as unknown as CabinetAdminPortalCard;

const installOf = (portal: {
    source: string;
    approval_status: string | null;
}) => ({ id: 'install-1', portals: portal }) as never;

describe('CabinetConnectionFlowService (мастер подключения портала)', () => {
    let keys: { get: jest.Mock };
    let connection: { status: jest.Mock };
    let cabinet: { portalCard: jest.Mock };
    let installs: { findActiveInstall: jest.Mock };
    let components: { findComponents: jest.Mock };
    let authMode: { state: jest.Mock };
    let service: CabinetConnectionFlowService;

    beforeEach(() => {
        keys = { get: jest.fn().mockResolvedValue('rest/1/abcdef123') };
        connection = { status: jest.fn().mockResolvedValue(connectionOf({})) };
        cabinet = { portalCard: jest.fn().mockResolvedValue(cardOf({})) };
        installs = {
            findActiveInstall: jest.fn().mockResolvedValue(
                installOf({
                    source: 'marketplace',
                    approval_status: 'approved',
                }),
            ),
        };
        components = {
            findComponents: jest.fn().mockResolvedValue([
                {
                    component_type: 'placement',
                    component_code: 'LEFT_MENU:report-sales',
                    product_code: 'sales',
                    status: 'installed',
                    reason_code: null,
                },
                {
                    component_type: 'pbx_entities',
                    component_code: '',
                    product_code: 'sales',
                    status: 'installed',
                    reason_code: null,
                },
            ]),
        };
        authMode = {
            state: jest.fn().mockResolvedValue({ mode: 'app', stored: true }),
        };
        const widgets = new WidgetCatalogService(
            { get: jest.fn() } as unknown as ConfigService,
            envOnlyReader(() => undefined),
        );
        service = new CabinetConnectionFlowService(
            new ConnectionFlowFactsReader(
                keys as unknown as PortalKeysService,
                connection as unknown as LocalAppConnectionService,
                cabinet as unknown as CabinetAdminService,
                installs as unknown as MarketplaceAuthRepository,
                components as unknown as MarketplaceComponentStateRepository,
                widgets,
                authMode as unknown as CabinetAuthModeService,
            ),
        );
    });

    const statuses = async (): Promise<Record<string, string>> =>
        Object.fromEntries(
            (await service.flow(CTX)).steps.map(step => [
                step.code,
                step.status,
            ]),
        );

    it('подключённый портал: все шаги по порядку сделаны, у каждого строка и подсказка', async () => {
        const flow = await service.flow(CTX);

        expect(flow.portalId).toBe(12);
        expect(flow.domain).toBe('company.bitrix24.ru');
        expect(flow.steps.map(step => step.code)).toEqual([
            ...CONNECTION_FLOW_STEPS,
        ]);
        expect(flow.steps.every(step => step.status === 'done')).toBe(true);
        for (const step of flow.steps) {
            expect(step.title.length).toBeGreaterThan(5);
            expect(step.summary.length).toBeGreaterThan(5);
            expect(step.hint.length).toBeGreaterThan(5);
        }
        const byCode = Object.fromEntries(
            flow.steps.map(step => [step.code, step]),
        );
        expect(byCode.organization.summary).toBe(
            'Организация «ООО Ромашка», владелец — Петрова Анна.',
        );
        expect(byCode.install.summary).toBe(
            'Установлено 12.12.2026 14:30, токен обновлён 12.12.2026 14:30.',
        );
        expect(byCode.widgets.summary).toBe(
            'Виджетов выбрано: 1, мест встройки стоит: 1 из 1.',
        );
        expect(installs.findActiveInstall).toHaveBeenCalledWith({
            memberId: 'member-1',
        });
        expect(authMode.state).toHaveBeenCalledWith({
            domain: 'company.bitrix24.ru',
            memberId: 'member-1',
            portalId: 12,
        });
    });

    it('новый портал без ничего: всё «нужно сделать», сущности — старым способом', async () => {
        keys.get.mockResolvedValue(null);
        connection.status.mockResolvedValue(
            connectionOf({ keys: false, installed: false, refreshOk: null }),
        );
        cabinet.portalCard.mockResolvedValue(
            cardOf({ organization: null, owner: false, widgets: [] }),
        );
        installs.findActiveInstall.mockResolvedValue(null);
        authMode.state.mockResolvedValue({ mode: 'auto', stored: false });

        expect(await statuses()).toEqual({
            webhook: 'todo',
            app_keys: 'todo',
            install: 'todo',
            organization: 'todo',
            widgets: 'todo',
            entities: 'warn',
            auth_mode: 'todo',
        });
        expect(components.findComponents).not.toHaveBeenCalled();
    });

    it('установка ждёт одобрения, виджеты стоят не все, токен не обновился', async () => {
        connection.status.mockResolvedValue(connectionOf({ refreshOk: false }));
        cabinet.portalCard.mockResolvedValue(
            cardOf({ widgets: ['report-sales', 'event-sales'] }),
        );
        components.findComponents.mockResolvedValue([
            {
                component_type: 'placement',
                component_code: 'LEFT_MENU:report-sales',
                product_code: 'sales',
                status: 'installed',
                reason_code: null,
            },
            {
                component_type: 'placement',
                component_code: 'CRM_DEAL_DETAIL_TAB:event-sales',
                product_code: 'sales',
                status: 'error',
                reason_code: 'bitrix_error',
            },
            {
                component_type: 'pbx_entities',
                component_code: '',
                product_code: 'sales',
                status: 'pending',
                reason_code: 'awaiting_approval',
            },
        ]);
        authMode.state.mockResolvedValue({ mode: 'webhook', stored: true });

        const flow = await service.flow(CTX);
        const byCode = Object.fromEntries(
            flow.steps.map(step => [step.code, step]),
        );

        expect(byCode.install.status).toBe('warn');
        expect(byCode.widgets.status).toBe('warn');
        expect(byCode.widgets.summary).toBe(
            'Виджетов выбрано: 2, мест встройки стоит: 1 из 7.',
        );
        expect(byCode.widgets.hint).toContain('«Обновить виджеты»');
        expect(byCode.entities.status).toBe('blocked');
        expect(byCode.auth_mode.status).toBe('todo');
        // Строки для человека — без внутренних кодов.
        for (const step of flow.steps) {
            expect(`${step.summary} ${step.hint}`).not.toMatch(
                /awaiting_approval|bitrix_error|nestKey|app_widgets|pbx_entities/,
            );
        }
    });

    it('места виджета из админки: сводка считает по действующему каталогу', async () => {
        const widgets = new WidgetCatalogService(
            { get: jest.fn() } as unknown as ConfigService,
            envOnlyReader(key =>
                key === 'MARKETPLACE_WIDGET_PLACES_REPORT_SALES'
                    ? 'LEFT_MENU, TASK_VIEW_TAB'
                    : undefined,
            ),
        );
        service = new CabinetConnectionFlowService(
            new ConnectionFlowFactsReader(
                keys as unknown as PortalKeysService,
                connection as unknown as LocalAppConnectionService,
                cabinet as unknown as CabinetAdminService,
                installs as unknown as MarketplaceAuthRepository,
                components as unknown as MarketplaceComponentStateRepository,
                widgets,
                authMode as unknown as CabinetAuthModeService,
            ),
        );

        const step = (await service.flow(CTX)).steps.find(
            item => item.code === 'widgets',
        );

        expect(step?.status).toBe('warn');
        expect(step?.summary).toBe(
            'Виджетов выбрано: 1, мест встройки стоит: 1 из 2.',
        );
    });

    it('легаси-портал и удалённое приложение: сущности — оговорка или «сначала установка»', async () => {
        installs.findActiveInstall.mockResolvedValue(
            installOf({ source: 'legacy', approval_status: null }),
        );
        expect((await statuses()).entities).toBe('warn');

        installs.findActiveInstall.mockResolvedValue(null);
        connection.status.mockResolvedValue(connectionOf({ installed: false }));
        cabinet.portalCard.mockResolvedValue(
            cardOf({ uninstalledAt: '2026-12-10T09:00:00.000Z' }),
        );
        const removed = await statuses();
        expect(removed.install).toBe('todo');
        expect(removed.entities).toBe('blocked');
        expect(removed.widgets).toBe('blocked');
        expect(removed.auth_mode).toBe('warn');
    });

    it('портал без member_id ищет установку по домену', async () => {
        await service.flow({
            ...CTX,
            portal: { ...CTX.portal!, memberId: null },
        });
        expect(installs.findActiveInstall).toHaveBeenCalledWith({
            domain: 'company.bitrix24.ru',
        });
    });
});
