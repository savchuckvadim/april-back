import { ConfigService } from '@nestjs/config';
import { Portal } from 'generated/prisma';
import { MarketplaceInstallService } from '../services/marketplace-install.service';
import {
    InstallChannel,
    PortalRequest,
} from '../lib/parse-install-params.util';
import {
    InstallStatus,
    MarketplaceInstallRepository,
} from '../persistence/marketplace-install.repository';
import { MarketplaceEventSyncService } from '../services/marketplace-event-sync.service';
import { MarketplaceLocalAppService } from '../services/marketplace-local-app.service';
import { MarketplaceRequestVerifierService } from '../services/marketplace-request-verifier.service';

type RepoMock = jest.Mocked<
    Pick<
        MarketplaceInstallRepository,
        | 'upsertPortal'
        | 'upsertInstall'
        | 'updateInstallStatus'
        | 'upsertComponents'
        | 'markPlacementsDropped'
        | 'findPortalProducts'
        | 'logEvent'
    >
>;
type EventSyncMock = jest.Mocked<
    Pick<MarketplaceEventSyncService, 'syncEvents'>
>;
type LocalAppMock = jest.Mocked<
    Pick<MarketplaceLocalAppService, 'onPortalInstalled'>
>;

const PORTAL = { id: BigInt(1), member_id: 'member-1' } as Portal;

describe('MarketplaceInstallService (пайплайн установки)', () => {
    let service: MarketplaceInstallService;
    let verifier: jest.Mocked<
        Pick<MarketplaceRequestVerifierService, 'verify'>
    >;
    let repo: RepoMock;
    let eventSync: EventSyncMock;
    let localApp: LocalAppMock;

    const onAppInstallBody = {
        event: 'ONAPPINSTALL',
        auth: JSON.stringify({
            access_token: 'at',
            refresh_token: 'rt',
            expires_in: 3600,
            application_token: 'app-token',
            domain: 'portal.bitrix24.ru',
            member_id: 'member-1',
        }),
    };

    beforeEach(() => {
        verifier = {
            verify: jest.fn(payload =>
                Promise.resolve({
                    ok: true,
                    request: payload as PortalRequest,
                    profile: { ok: true, isAdmin: true },
                    isFirstConnection: true,
                }),
            ),
        };
        repo = {
            upsertPortal: jest
                .fn()
                .mockResolvedValue({ portal: PORTAL, created: false }),
            upsertInstall: jest.fn().mockResolvedValue({ id: 'install-uuid' }),
            updateInstallStatus: jest.fn().mockResolvedValue(undefined),
            upsertComponents: jest.fn().mockResolvedValue(undefined),
            markPlacementsDropped: jest.fn().mockResolvedValue(undefined),
            findPortalProducts: jest.fn().mockResolvedValue([]),
            logEvent: jest.fn().mockResolvedValue(undefined),
        };
        eventSync = {
            syncEvents: jest.fn().mockResolvedValue({
                bound: 3,
                unbound: 0,
                errors: 0,
                total: 3,
            }),
        };
        localApp = {
            onPortalInstalled: jest.fn().mockResolvedValue(undefined),
        };
        const configService = {
            get: jest.fn().mockReturnValue(undefined),
        } as unknown as ConfigService;

        service = new MarketplaceInstallService(
            verifier as unknown as MarketplaceRequestVerifierService,
            repo as unknown as MarketplaceInstallRepository,
            eventSync as unknown as MarketplaceEventSyncService,
            localApp as unknown as MarketplaceLocalAppService,
            configService,
        );
    });

    it('успешная установка: токены → правила локального приложения → sync событий → installed', async () => {
        const result = await service.installFromBitrixRequest(
            onAppInstallBody,
            undefined,
        );

        expect(result.status).toBe('success');
        expect(result.channel).toBe(InstallChannel.EVENT);
        expect(result.appId).toBe('install-uuid');

        // портал по member_id + домену
        expect(repo.upsertPortal).toHaveBeenCalledWith({
            memberId: 'member-1',
            domain: 'portal.bitrix24.ru',
        });
        // правила локального приложения знают, создан ли портал установкой
        expect(localApp.onPortalInstalled).toHaveBeenCalledWith({
            portal: PORTAL,
            created: false,
            domain: 'portal.bitrix24.ru',
            memberId: 'member-1',
        });
        expect(eventSync.syncEvents).toHaveBeenCalledWith(
            'portal.bitrix24.ru',
            'at',
        );
        // финальный статус — installed
        expect(repo.updateInstallStatus).toHaveBeenLastCalledWith(
            'install-uuid',
            InstallStatus.INSTALLED,
        );
    });

    /*
     * На действующих порталах виджеты уже стоят старыми привязками —
     * автоматическая установка дала бы дубли (решение владельца 07.11.2026).
     * Виджеты ставит только админ по списку app_widgets.
     */
    it('виджеты при установке не ставятся: статус placements_bound не выставляется, компонентов placement нет', async () => {
        await service.installFromBitrixRequest(onAppInstallBody, undefined);

        const statuses = repo.updateInstallStatus.mock.calls.map(
            call => call[1],
        );
        expect(statuses).not.toContain(InstallStatus.PLACEMENTS_BOUND);
        const componentTypes = repo.upsertComponents.mock.calls.flatMap(call =>
            call[2].map(component => component.componentType),
        );
        expect(componentTypes).not.toContain('placement');
    });

    it('новый портал (создан установкой) → правила локального приложения получают created=true', async () => {
        repo.upsertPortal.mockResolvedValue({ portal: PORTAL, created: true });

        await service.installFromBitrixRequest(onAppInstallBody, undefined);

        expect(localApp.onPortalInstalled).toHaveBeenCalledWith(
            expect.objectContaining({ created: true }),
        );
    });

    it('iframe-канал (PLACEMENT=DEFAULT) проходит тот же пайплайн', async () => {
        const result = await service.installFromBitrixRequest(
            {
                PLACEMENT: 'DEFAULT',
                AUTH_ID: 'at',
                REFRESH_ID: 'rt',
                AUTH_EXPIRES: '3600',
                member_id: 'member-1',
                APP_SID: 'sid',
            },
            { DOMAIN: 'portal.bitrix24.ru' },
        );

        expect(result.status).toBe('success');
        expect(result.channel).toBe(InstallChannel.PLACEMENT);
        expect(eventSync.syncEvents).toHaveBeenCalled();
    });

    it('нет токенов → fail, пайплайн не запускается', async () => {
        const result = await service.installFromBitrixRequest(
            { PLACEMENT: 'DEFAULT' },
            { DOMAIN: 'portal.bitrix24.ru' },
        );

        expect(result.status).toBe('fail');
        expect(verifier.verify).not.toHaveBeenCalled();
        expect(repo.upsertPortal).not.toHaveBeenCalled();
        expect(localApp.onPortalInstalled).not.toHaveBeenCalled();
        expect(eventSync.syncEvents).not.toHaveBeenCalled();
    });

    it('запрос не прошёл проверку → fail с текстом для человека, портал и установку не трогаем', async () => {
        const message = 'Битрикс24 назвал другой портал';
        verifier.verify.mockResolvedValue({
            ok: false,
            reason: 'portal_mismatch',
            message,
        });

        const result = await service.installFromBitrixRequest(
            onAppInstallBody,
            undefined,
        );

        expect(result).toMatchObject({ status: 'fail', message });
        expect(repo.upsertPortal).not.toHaveBeenCalled();
        expect(repo.upsertInstall).not.toHaveBeenCalled();
        expect(repo.updateInstallStatus).not.toHaveBeenCalled();
        expect(localApp.onPortalInstalled).not.toHaveBeenCalled();
        expect(eventSync.syncEvents).not.toHaveBeenCalled();
        expect(repo.logEvent).toHaveBeenLastCalledWith(
            expect.objectContaining({
                event: 'INSTALL_EVENT',
                status: 'error',
                errorDetail: message,
            }),
        );
    });

    it('ставит не администратор → fail: виджеты и события портала не сбрасываем', async () => {
        verifier.verify.mockImplementation(payload =>
            Promise.resolve({
                ok: true,
                request: payload as PortalRequest,
                profile: { ok: true, isAdmin: false },
                isFirstConnection: false,
            }),
        );

        const result = await service.installFromBitrixRequest(
            onAppInstallBody,
            undefined,
        );

        expect(result.status).toBe('fail');
        expect(result.message).toMatch(/администратор/);
        expect(repo.upsertInstall).not.toHaveBeenCalled();
        expect(repo.markPlacementsDropped).not.toHaveBeenCalled();
        expect(eventSync.syncEvents).not.toHaveBeenCalled();
    });

    it('ошибка синхронизации событий → status=error с шагом events', async () => {
        eventSync.syncEvents.mockRejectedValue(
            new Error('event.bind failed: ONAPPUNINSTALL: ERR'),
        );

        const result = await service.installFromBitrixRequest(
            onAppInstallBody,
            undefined,
        );

        expect(result.status).toBe('fail');
        expect(repo.updateInstallStatus).toHaveBeenCalledWith(
            'install-uuid',
            InstallStatus.ERROR,
            'events',
            expect.stringContaining('event.bind'),
        );
    });

    /*
     * Живой случай april-dev 28.12.2026: приложение создали без галки
     * «Приложение само завершает установку» — Битрикс прислал событие
     * полями формы auth[access_token]=…, и установка не распознавалась.
     */
    it('событие Битрикса полями формы: установка проходит целиком', async () => {
        const result = await service.installFromBitrixRequest(
            {
                event: 'ONAPPINSTALL',
                data: { VERSION: '1', LANGUAGE_ID: 'ru' },
                auth: {
                    access_token: 'at',
                    refresh_token: 'rt',
                    expires_in: '3600',
                    application_token: 'app-token',
                    domain: 'portal.bitrix24.ru',
                    member_id: 'member-1',
                    status: 'L',
                },
            },
            undefined,
        );

        expect(result).toMatchObject({
            status: 'success',
            channel: InstallChannel.EVENT,
            domain: 'portal.bitrix24.ru',
        });
        expect(repo.updateInstallStatus).toHaveBeenLastCalledWith(
            'install-uuid',
            InstallStatus.INSTALLED,
        );
    });

    it('это установка, а не открытие: дата новая, отметки «виджет стоит» сброшены', async () => {
        await service.installFromBitrixRequest(onAppInstallBody, undefined);

        expect(repo.upsertInstall).toHaveBeenCalledWith(
            expect.objectContaining({ installation: true }),
        );
        expect(repo.markPlacementsDropped).toHaveBeenCalledWith('install-uuid');
    });

    it('сорванная установка видна в журнале с причиной', async () => {
        await service.installFromBitrixRequest(
            { PLACEMENT: 'DEFAULT' },
            { DOMAIN: 'portal.bitrix24.ru' },
        );

        expect(repo.logEvent).toHaveBeenLastCalledWith(
            expect.objectContaining({
                event: 'INSTALL_PLACEMENT',
                domain: 'portal.bitrix24.ru',
                status: 'error',
                errorDetail: 'Не хватает токенов в запросе установки',
            }),
        );
    });
});
