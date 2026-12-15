import { ConfigService } from '@nestjs/config';
import {
    MarketplaceComponentStateRepository,
    WidgetCatalogService,
} from '@lib/marketplace-core';
import {
    isVendorSettingKey,
    VendorSettingsReader,
    widgetUrlSettingKey,
} from '@lib/vendor-settings';
import { MARKETPLACE_WIDGET_CODES } from '../config/marketplace-manifest';
import { MarketplaceRouterService } from '../services/marketplace-router.service';
import { MarketplaceInstallService } from '../services/marketplace-install.service';
import {
    MarketplaceSessionService,
    PortalSessionState,
} from '../services/marketplace-session.service';
import { MarketplaceInstallRepository } from '../persistence/marketplace-install.repository';
import { InstallChannel } from '../lib/parse-install-params.util';
import { MarketplaceInstallResultDto } from '../dto/marketplace-install.dto';

type RepoMock = jest.Mocked<
    Pick<
        MarketplaceInstallRepository,
        'findInstallByMemberId' | 'findInstallByDomain'
    >
>;
type ComponentStateMock = jest.Mocked<
    Pick<MarketplaceComponentStateRepository, 'findComponents'>
>;

/** Установка marketplace-портала для проверок readiness-гейта */
const marketplaceInstall = (over: Record<string, unknown> = {}) => ({
    id: 'install-uuid',
    uninstalled_at: null,
    portals: {
        id: BigInt(1),
        member_id: 'member-1',
        domain: 'portal.bitrix24.ru',
        source: 'marketplace',
        approval_status: 'approved',
    },
    ...over,
});

describe('MarketplaceRouterService', () => {
    let service: MarketplaceRouterService;
    let installService: jest.Mocked<
        Pick<MarketplaceInstallService, 'storeFromPayload'>
    >;
    let sessionService: jest.Mocked<
        Pick<MarketplaceSessionService, 'openSession'>
    >;
    let repo: RepoMock;
    let componentState: ComponentStateMock;

    const openBody = {
        AUTH_ID: 'at',
        REFRESH_ID: 'rt',
        AUTH_EXPIRES: '3600',
        member_id: 'member-1',
        PLACEMENT: 'DEFAULT',
        LANG: 'ru',
    };
    const openQuery = { DOMAIN: 'portal.bitrix24.ru' };

    /** Роутер с каталогом виджетов: настройки из админки или только env. */
    const buildService = (
        configService: ConfigService = {
            get: jest.fn().mockReturnValue(undefined),
        } as unknown as ConfigService,
        settings?: VendorSettingsReader,
    ) =>
        new MarketplaceRouterService(
            installService as unknown as MarketplaceInstallService,
            sessionService as unknown as MarketplaceSessionService,
            configService,
            repo as unknown as MarketplaceInstallRepository,
            componentState as unknown as MarketplaceComponentStateRepository,
            new WidgetCatalogService(configService, settings),
        );

    beforeEach(() => {
        installService = {
            storeFromPayload: jest.fn().mockResolvedValue({
                status: 'success',
                channel: InstallChannel.OPEN,
            } as MarketplaceInstallResultDto),
        };
        sessionService = {
            openSession: jest.fn().mockResolvedValue({
                ok: true,
                state: PortalSessionState.ACTIVE,
                code: 'one-time-code',
            }),
        };
        // По умолчанию — легаси-мир: marketplace-установки нет, гейт молчит
        repo = {
            findInstallByMemberId: jest.fn().mockResolvedValue(null),
            findInstallByDomain: jest.fn().mockResolvedValue(null),
        };
        componentState = {
            findComponents: jest.fn().mockResolvedValue([]),
        };

        service = buildService();
    });

    it('открытие приложения: токены + сессия; в query — state и code, БЕЗ member_id', async () => {
        const result = await service.handleAppOpen(openBody, openQuery);

        expect(installService.storeFromPayload).toHaveBeenCalledTimes(1);
        expect(sessionService.openSession).toHaveBeenCalledTimes(1);
        expect(result.status).toBe('success');
        expect(result.state).toBe(PortalSessionState.ACTIVE);

        const url = new URL(result.redirectUrl);
        expect(url.origin + url.pathname).toBe(
            'https://bitrix.april-app.ru/cabinet',
        );
        expect(url.searchParams.get('domain')).toBe('portal.bitrix24.ru');
        expect(url.searchParams.get('lang')).toBe('ru');
        expect(url.searchParams.get('status')).toBe('success');
        expect(url.searchParams.get('state')).toBe('active');
        expect(url.searchParams.get('code')).toBe('one-time-code');
        // сырой member_id кабинету больше не передаётся — контекст через exchange
        expect(url.searchParams.get('member_id')).toBeNull();
    });

    it('верификация не пройдена: state=unauthorized, без code, status=fail', async () => {
        sessionService.openSession.mockResolvedValue({
            ok: false,
            reason: 'rest_verify_failed',
        });

        const result = await service.handleAppOpen(openBody, openQuery);

        expect(result.status).toBe('fail');
        const url = new URL(result.redirectUrl);
        expect(url.searchParams.get('state')).toBe('unauthorized');
        expect(url.searchParams.get('reason')).toBe('rest_verify_failed');
        expect(url.searchParams.get('code')).toBeNull();
    });

    it('открытие виджета: redirect на frontUrl виджета из эталона (свой домен) + PLACEMENT_OPTIONS', async () => {
        const result = await service.handlePlacementOpen(
            'event-sales',
            {
                ...openBody,
                PLACEMENT: 'CRM_DEAL_DETAIL_TAB',
                PLACEMENT_OPTIONS: '{"ID":"1"}',
            },
            openQuery,
        );

        const url = new URL(result.redirectUrl);
        // цель — адрес фронта виджета из каталога, НЕ домен кабинета
        expect(url.origin + url.pathname).toBe(
            'https://next.april-app.ru/sales',
        );
        expect(url.searchParams.get('placement_options')).toBe('{"ID":"1"}');
        expect(url.searchParams.get('domain')).toBe('portal.bitrix24.ru');
        expect(result.placement).toBe('CRM_DEAL_DETAIL_TAB');
    });

    it('env-подмена frontUrl: MARKETPLACE_WIDGET_URL_<КОД> приоритетнее манифеста', async () => {
        const configService = {
            get: jest.fn((key: string) =>
                key === 'MARKETPLACE_WIDGET_URL_EVENT_SALES'
                    ? 'https://new-front.example.com/events'
                    : undefined,
            ),
        } as unknown as ConfigService;
        const overridden = buildService(configService);

        const result = await overridden.handlePlacementOpen(
            'event-sales',
            openBody,
            openQuery,
        );

        const url = new URL(result.redirectUrl);
        expect(url.origin + url.pathname).toBe(
            'https://new-front.example.com/events',
        );
    });

    /*
     * Адреса фронтов — настройки вендора из админки (vendor_settings):
     * сменили адрес — все порталы открывают новый фронт без перепривязки.
     */
    it('адрес из админки (настройки вендора) приоритетнее каталога по умолчанию', async () => {
        const override = (key: string): string | null =>
            key === 'MARKETPLACE_WIDGET_URL_KONSTRUCTOR'
                ? 'https://konstructor-v2.april-app.ru/'
                : null;
        const settings: VendorSettingsReader = {
            get: jest.fn((key: string) => Promise.resolve(override(key))),
            getMany: jest.fn((keys: readonly string[]) =>
                Promise.resolve(
                    Object.fromEntries(keys.map(key => [key, override(key)])),
                ),
            ),
        };
        const fromAdmin = buildService(
            { get: jest.fn() } as unknown as ConfigService,
            settings,
        );

        const konstructor = new URL(
            (
                await fromAdmin.handlePlacementOpen(
                    'konstructor',
                    openBody,
                    openQuery,
                )
            ).redirectUrl,
        );
        const events = new URL(
            (
                await fromAdmin.handlePlacementOpen(
                    'event-sales',
                    openBody,
                    openQuery,
                )
            ).redirectUrl,
        );

        expect(konstructor.origin).toBe('https://konstructor-v2.april-app.ru');
        expect(events.origin + events.pathname).toBe(
            'https://next.april-app.ru/sales',
        );
    });

    it('настройки не прочитались — адрес по умолчанию, виджет открывается', async () => {
        const broken = buildService(
            { get: jest.fn() } as unknown as ConfigService,
            {
                get: jest.fn().mockRejectedValue(new Error('db down')),
                getMany: jest.fn().mockRejectedValue(new Error('db down')),
            },
        );

        const result = await broken.handlePlacementOpen(
            'report-sales',
            openBody,
            openQuery,
        );

        const url = new URL(result.redirectUrl);
        expect(url.origin + url.pathname).toBe(
            'https://next.april-app.ru/kpi-sales/report',
        );
    });

    it('неверный адрес в настройке игнорируется — адрес по умолчанию', async () => {
        const invalid = buildService({
            get: jest.fn((key: string) =>
                key === 'MARKETPLACE_WIDGET_URL_EVENT_SALES'
                    ? 'next.april-app.ru/sales-v2'
                    : undefined,
            ),
        } as unknown as ConfigService);

        const result = await invalid.handlePlacementOpen(
            'event-sales',
            openBody,
            openQuery,
        );

        const url = new URL(result.redirectUrl);
        expect(url.origin + url.pathname).toBe(
            'https://next.april-app.ru/sales',
        );
    });

    it('у каждого виджета манифеста есть ключ адреса в настройках вендора', () => {
        const missing = MARKETPLACE_WIDGET_CODES.map(
            widgetUrlSettingKey,
        ).filter(key => !isVendorSettingKey(key));
        expect(missing).toEqual([]);
    });

    it('report-sales редиректит на страницу отчёта (next.april-app.ru/kpi-sales/report)', async () => {
        const result = await service.handlePlacementOpen(
            'report-sales',
            openBody,
            openQuery,
        );
        const url = new URL(result.redirectUrl);
        expect(url.origin + url.pathname).toBe(
            'https://next.april-app.ru/kpi-sales/report',
        );
    });

    it('неизвестный код плейсмента: fail + redirect в кабинет с reason=unknown_placement, токены не сохраняются', async () => {
        const result = await service.handlePlacementOpen(
            'no-such-widget',
            openBody,
            openQuery,
        );

        expect(result.status).toBe('fail');
        expect(installService.storeFromPayload).not.toHaveBeenCalled();

        const url = new URL(result.redirectUrl);
        expect(url.origin + url.pathname).toBe(
            'https://bitrix.april-app.ru/cabinet',
        );
        expect(url.searchParams.get('reason')).toBe('unknown_placement');
        expect(url.searchParams.get('status')).toBe('fail');
    });

    it('открытие без токенов: fail в статусе, но redirect всё равно строится', async () => {
        installService.storeFromPayload.mockResolvedValue({
            status: 'fail',
            channel: InstallChannel.OPEN,
            message: 'нет токенов',
        } as MarketplaceInstallResultDto);

        const result = await service.handleAppOpen({}, openQuery);

        expect(result.status).toBe('fail');
        const url = new URL(result.redirectUrl);
        expect(url.searchParams.get('status')).toBe('fail');
    });

    it('хук списков: отвечает ok без redirect', () => {
        const result = service.handleListHook('kpi-sync', openBody, openQuery);
        expect(result).toEqual({ status: 'ok', code: 'kpi-sync' });
        expect(installService.storeFromPayload).not.toHaveBeenCalled();
    });

    describe('readiness-гейт виджетов (заглушка «не готово»)', () => {
        it('сущности продукта установлены (агрегат installed) → обычный redirect', async () => {
            repo.findInstallByMemberId.mockResolvedValue(
                marketplaceInstall() as never,
            );
            componentState.findComponents.mockResolvedValue([
                { component_code: '', status: 'installed' },
            ] as never);

            const result = await service.handlePlacementOpen(
                'event-sales',
                openBody,
                openQuery,
            );

            expect(result.stubHtml).toBeUndefined();
            expect(new URL(result.redirectUrl).origin).toBe(
                'https://next.april-app.ru',
            );
        });

        it('сущности НЕ установлены (идёт provisioning) → HTML-заглушка вместо redirect', async () => {
            repo.findInstallByMemberId.mockResolvedValue(
                marketplaceInstall() as never,
            );
            componentState.findComponents.mockResolvedValue([
                { component_code: '', status: 'installing', reason_code: null },
            ] as never);

            const result = await service.handlePlacementOpen(
                'event-sales',
                openBody,
                openQuery,
            );

            expect(result.stubHtml).toContain(
                'Портал не подключён к сервису April',
            );
            expect(result.stubHtml).toContain(
                'Идёт подключение портала к внешнему сервису April',
            );
            expect(result.redirectUrl).toBe('');
        });

        it('портал ждёт одобрения (awaiting_approval) → заглушка с текстом про одобрение', async () => {
            repo.findInstallByMemberId.mockResolvedValue(
                marketplaceInstall() as never,
            );
            componentState.findComponents.mockResolvedValue([
                {
                    component_code: '',
                    status: 'pending',
                    reason_code: 'awaiting_approval',
                },
            ] as never);

            const result = await service.handlePlacementOpen(
                'event-sales',
                openBody,
                openQuery,
            );

            // рефрейм под «Немонетизируемое»: описываем отсутствие
            // подключения к внешнему сервису, а не «выключенный функционал»
            expect(result.stubHtml).toContain(
                'клиентский интерфейс внешнего сервиса April',
            );
        });

        it('blocked-портал → заглушка «доступ приостановлен»', async () => {
            repo.findInstallByMemberId.mockResolvedValue(
                marketplaceInstall({
                    portals: {
                        id: BigInt(1),
                        member_id: 'member-1',
                        domain: 'portal.bitrix24.ru',
                        source: 'marketplace',
                        approval_status: 'blocked',
                    },
                }) as never,
            );

            const result = await service.handlePlacementOpen(
                'event-sales',
                openBody,
                openQuery,
            );

            expect(result.stubHtml).toContain('Портал отключён от сервиса');
            expect(componentState.findComponents).not.toHaveBeenCalled();
        });

        it('приложение удалено → заглушка с названием April, без отсылки к Маркету', async () => {
            repo.findInstallByMemberId.mockResolvedValue(
                marketplaceInstall({ uninstalled_at: new Date() }) as never,
            );

            const result = await service.handlePlacementOpen(
                'event-sales',
                openBody,
                openQuery,
            );

            expect(result.stubHtml).toContain(
                'Приложение April удалено с портала. Чтобы вернуть его, напишите в поддержку April или переустановите приложение.',
            );
            expect(result.stubHtml).toContain('<title>April</title>');
            expect(result.stubHtml).not.toContain('Менеджер Гарант');
            expect(result.stubHtml).not.toContain('Маркет');
        });

        it('ЛЕГАСИ-портал (approval_status NULL) → гейт пропускает без проверки компонентов', async () => {
            repo.findInstallByMemberId.mockResolvedValue(
                marketplaceInstall({
                    portals: {
                        id: BigInt(1),
                        member_id: 'member-1',
                        domain: 'portal.bitrix24.ru',
                        source: 'legacy',
                        approval_status: null,
                    },
                }) as never,
            );

            const result = await service.handlePlacementOpen(
                'event-sales',
                openBody,
                openQuery,
            );

            expect(result.stubHtml).toBeUndefined();
            expect(componentState.findComponents).not.toHaveBeenCalled();
        });

        it('нет marketplace-установки вовсе → гейт молчит (легаси-мир)', async () => {
            const result = await service.handlePlacementOpen(
                'event-sales',
                openBody,
                openQuery,
            );
            expect(result.stubHtml).toBeUndefined();
            expect(result.redirectUrl).toContain('next.april-app.ru/sales');
        });
    });
});
