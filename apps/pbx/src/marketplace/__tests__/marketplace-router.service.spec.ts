import { ConfigService } from '@nestjs/config';
import { MarketplaceComponentStateRepository } from '@lib/marketplace-core';
import { isVendorSettingKey, widgetUrlSettingKey } from '@lib/vendor-settings';
import { MARKETPLACE_WIDGET_CODES } from '../config/marketplace-manifest';
import { MarketplaceRouterService } from '../services/marketplace-router.service';
import { MarketplaceOpenTokenService } from '../services/marketplace-open-token.service';
import { MarketplaceRequestVerifierService } from '../services/marketplace-request-verifier.service';
import {
    MarketplaceSessionService,
    PortalSessionState,
} from '../services/marketplace-session.service';
import { MarketplaceInstallRepository } from '../persistence/marketplace-install.repository';
import {
    InstallChannel,
    PortalRequest,
} from '../lib/parse-install-params.util';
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
    let verifier: jest.Mocked<
        Pick<MarketplaceRequestVerifierService, 'verify'>
    >;
    let openToken: jest.Mocked<Pick<MarketplaceOpenTokenService, 'store'>>;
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
    const profile = { ok: true, id: '7', isAdmin: false };

    beforeEach(() => {
        verifier = {
            verify: jest.fn(payload =>
                Promise.resolve({
                    ok: true,
                    request: payload as PortalRequest,
                    profile,
                }),
            ),
        };
        openToken = {
            store: jest.fn().mockResolvedValue({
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

        service = new MarketplaceRouterService(
            verifier as unknown as MarketplaceRequestVerifierService,
            openToken as unknown as MarketplaceOpenTokenService,
            sessionService as unknown as MarketplaceSessionService,
            { get: () => undefined } as unknown as ConfigService,
            repo as unknown as MarketplaceInstallRepository,
            componentState as unknown as MarketplaceComponentStateRepository,
        );
    });

    it('открытие приложения: токены + сессия; в query — state и code, БЕЗ member_id', async () => {
        const result = await service.handleAppOpen(openBody, openQuery);

        const request: unknown = expect.objectContaining({
            access_token: 'at',
            domain: 'portal.bitrix24.ru',
            member_id: 'member-1',
        });
        expect(verifier.verify).toHaveBeenCalledWith(request);
        expect(openToken.store).toHaveBeenCalledWith(request);
        expect(sessionService.openSession).toHaveBeenCalledWith(
            request,
            profile,
        );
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

    it('проверка не пройдена: state=unauthorized, без code; в базу ничего не пишем', async () => {
        verifier.verify.mockResolvedValue({
            ok: false,
            reason: 'rest_verify_failed',
            message: 'Битрикс24 не подтвердил вход',
        });

        const result = await service.handleAppOpen(openBody, openQuery);

        expect(result.status).toBe('fail');
        const url = new URL(result.redirectUrl);
        expect(url.searchParams.get('state')).toBe('unauthorized');
        expect(url.searchParams.get('reason')).toBe('rest_verify_failed');
        expect(url.searchParams.get('code')).toBeNull();
        expect(openToken.store).not.toHaveBeenCalled();
        expect(sessionService.openSession).not.toHaveBeenCalled();
    });

    it('запрос верный, но установка не сохранилась: сессии нет, причина в query', async () => {
        sessionService.openSession.mockResolvedValue({
            ok: false,
            reason: 'not_installed',
        });

        const result = await service.handleAppOpen(openBody, openQuery);

        expect(result.status).toBe('fail');
        const url = new URL(result.redirectUrl);
        expect(url.searchParams.get('state')).toBe('unauthorized');
        expect(url.searchParams.get('reason')).toBe('not_installed');
    });

    /*
     * Прежние привязки вели сюда, и мы переводили фрейм на фронт. Битрикс
     * отвечает только домену обработчика — виджет навсегда оставался на
     * заставке (april-dev, 28.12.2026).
     */
    it('прежняя привязка виджета: страница «обновить вкладку» вместо перехода на фронт', async () => {
        const result = await service.handlePlacementOpen(
            'event-sales',
            { ...openBody, PLACEMENT: 'CRM_DEAL_DETAIL_TAB' },
            openQuery,
        );

        expect(result.redirectUrl).toBe('');
        expect(result.stubHtml).toContain('Вкладку нужно обновить');
        expect(result.placement).toBe('CRM_DEAL_DETAIL_TAB');
    });

    it('прежняя привязка могла остаться от другого приложения — её токен не сохраняем', async () => {
        await service.handlePlacementOpen('event-sales', openBody, openQuery);
        expect(openToken.store).not.toHaveBeenCalled();
    });

    it('у каждого виджета манифеста есть ключ адреса в настройках вендора', () => {
        const missing = MARKETPLACE_WIDGET_CODES.map(
            widgetUrlSettingKey,
        ).filter(key => !isVendorSettingKey(key));
        expect(missing).toEqual([]);
    });

    it('неизвестный код плейсмента: fail + redirect в кабинет с reason=unknown_placement, токены не сохраняются', async () => {
        const result = await service.handlePlacementOpen(
            'no-such-widget',
            openBody,
            openQuery,
        );

        expect(result.status).toBe('fail');
        expect(openToken.store).not.toHaveBeenCalled();

        const url = new URL(result.redirectUrl);
        expect(url.origin + url.pathname).toBe(
            'https://bitrix.april-app.ru/cabinet',
        );
        expect(url.searchParams.get('reason')).toBe('unknown_placement');
        expect(url.searchParams.get('status')).toBe('fail');
    });

    it('открытие без токенов: fail в статусе, но redirect всё равно строится', async () => {
        openToken.store.mockResolvedValue({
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
        expect(openToken.store).not.toHaveBeenCalled();
    });

    describe('прежняя привязка: своя причина, если портал не подключён', () => {
        it('сущности продукта установлены (агрегат installed) → «обновить вкладку»', async () => {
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

            expect(result.stubHtml).toContain('Вкладку нужно обновить');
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

            expect(result.stubHtml).toContain('Вкладку нужно обновить');
            expect(componentState.findComponents).not.toHaveBeenCalled();
        });

        it('нет marketplace-установки вовсе → гейт молчит (легаси-мир)', async () => {
            const result = await service.handlePlacementOpen(
                'event-sales',
                openBody,
                openQuery,
            );
            expect(result.stubHtml).toContain('Вкладку нужно обновить');
        });
    });
});
