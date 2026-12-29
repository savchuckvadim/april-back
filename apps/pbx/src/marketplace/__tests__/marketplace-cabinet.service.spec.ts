import { NotFoundException } from '@nestjs/common';
import {
    DEFAULT_WIDGET_CATALOG,
    MarketplaceComponentStateRepository,
    WidgetCatalogService,
} from '@lib/marketplace-core';
import { MarketplaceCabinetService } from '../services/marketplace-cabinet.service';
import { MarketplaceInstallRepository } from '../persistence/marketplace-install.repository';
import { PortalSessionState } from '../services/marketplace-session.service';

type RepoMock = jest.Mocked<
    Pick<
        MarketplaceInstallRepository,
        'findInstallWithClient' | 'findPortalProducts'
    >
>;
type ComponentStateMock = jest.Mocked<
    Pick<MarketplaceComponentStateRepository, 'findComponents'>
>;

type InstallWithClient = Awaited<
    ReturnType<MarketplaceInstallRepository['findInstallWithClient']>
>;

type ComponentRows = Awaited<
    ReturnType<MarketplaceComponentStateRepository['findComponents']>
>;

/** Строки журнала установки: [ось, код, статус, причина]. */
const componentRows = (
    ...rows: [string, string, string, string?][]
): ComponentRows =>
    rows.map(([type, code, status, reason]) => ({
        marketplace_install_id: 'install-uuid',
        product_code: 'sales',
        component_type: type,
        component_code: code,
        status,
        reason_code: reason ?? null,
    })) as unknown as ComponentRows;

const installFixture = () => ({
    id: 'install-uuid',
    install_status: 'installed',
    uninstalled_at: null,
    portals: {
        id: BigInt(7),
        approval_status: 'approved',
        client_id: BigInt(5),
        clients: {
            id: BigInt(5),
            name: 'ООО «Ромашка»',
            email: 'director@romashka.ru',
        },
    },
});

describe('MarketplaceCabinetService (сводка кабинета)', () => {
    let service: MarketplaceCabinetService;
    let repo: RepoMock;
    let componentState: ComponentStateMock;

    beforeEach(() => {
        repo = {
            findInstallWithClient: jest
                .fn()
                .mockResolvedValue(installFixture()),
            findPortalProducts: jest.fn().mockResolvedValue([
                {
                    product_code: 'sales',
                    status: 'active',
                    activated_at: new Date('2026-07-18T10:00:00Z'),
                },
            ]),
        };
        componentState = {
            findComponents: jest.fn().mockResolvedValue([
                {
                    product_code: 'sales',
                    component_type: 'pbx_entities',
                    component_code: '',
                    status: 'installed',
                    reason_code: null,
                },
                {
                    product_code: 'sales',
                    component_type: 'pbx_entities',
                    component_code: 'rpa:sales',
                    status: 'skipped',
                    reason_code: 'tariff_restricted',
                },
            ]),
        };
        service = new MarketplaceCabinetService(
            repo as unknown as MarketplaceInstallRepository,
            componentState as unknown as MarketplaceComponentStateRepository,
            {
                catalog: () => Promise.resolve([...DEFAULT_WIDGET_CATALOG]),
            } as unknown as WidgetCatalogService,
        );
    });

    it('сводка: состояние, организация, продукты и компоненты', async () => {
        const summary = await service.getSummary('member-1');

        expect(summary.state).toBe(PortalSessionState.ACTIVE);
        expect(summary.organization?.name).toBe('ООО «Ромашка»');
        expect(summary.products).toEqual([
            {
                code: 'sales',
                status: 'active',
                activatedAt: '2026-07-18T10:00:00.000Z',
            },
        ]);
        expect(summary.components).toHaveLength(2);
        expect(summary.components[1]).toEqual(
            expect.objectContaining({
                componentCode: 'rpa:sales',
                status: 'skipped',
                reasonCode: 'tariff_restricted',
            }),
        );
        expect(summary.installStatus).toBe('installed');
    });

    it('виджеты и сущности названы по-русски, внутренние шаги — без названия', async () => {
        componentState.findComponents.mockResolvedValue(
            componentRows(
                ['placement', 'CRM_DEAL_DETAIL_TAB:event-sales', 'installed'],
                ['pbx_entities', '', 'installed'],
                ['pbx_entities', 'smart:cold', 'installed'],
            ),
        );

        const { components } = await service.getSummary('member-1');

        expect(components.map(component => component.title)).toEqual([
            expect.stringMatching(/^ОП Звонки — \S/),
            'Поля, смарт-процессы и справочники',
            null,
        ]);
    });

    it('портал заведён вручную — без строк про одобрение и архив сценариев', async () => {
        const manual = installFixture();
        repo.findInstallWithClient.mockResolvedValue({
            ...manual,
            portals: { ...manual.portals, approval_status: null },
        } as unknown as InstallWithClient);
        componentState.findComponents.mockResolvedValue(
            componentRows(
                ['placement', 'LEFT_MENU:report-sales', 'installed'],
                ['pbx_entities', '', 'pending', 'awaiting_approval'],
                ['smart_scenario', 'cold-call', 'skipped', 'bitrix_archive'],
            ),
        );

        const { components, state } = await service.getSummary('member-1');

        expect(state).toBe(PortalSessionState.ACTIVE);
        expect(components.map(component => component.componentType)).toEqual([
            'placement',
        ]);
    });

    it('установка не найдена/удалена → NotFoundException', async () => {
        repo.findInstallWithClient.mockResolvedValue(null);
        await expect(service.getSummary('ghost')).rejects.toBeInstanceOf(
            NotFoundException,
        );
    });
});
