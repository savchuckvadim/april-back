import type { Server } from 'node:http';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import {
    MarketplaceAppSecretsResolver,
    MarketplaceComponentStateRepository,
} from '@lib/marketplace-core';
import request from 'supertest';
import { BitrixAuthServerClient } from '../clients/bitrix-auth-server.client';
import { MarketplaceBxClient } from '../clients/marketplace-bx.client';
import { MarketplaceRouterController } from '../controllers/marketplace-router.controller';
import { KnownPortalRepository } from '../persistence/known-portal.repository';
import { MarketplaceInstallRepository } from '../persistence/marketplace-install.repository';
import { MarketplaceAppOpenService } from '../services/marketplace-app-open.service';
import { MarketplaceLocalAppService } from '../services/marketplace-local-app.service';
import { MarketplaceOpenTokenService } from '../services/marketplace-open-token.service';
import { MarketplaceRequestVerifierService } from '../services/marketplace-request-verifier.service';
import { MarketplaceRouterService } from '../services/marketplace-router.service';
import {
    MarketplaceSessionService,
    PortalSessionState,
} from '../services/marketplace-session.service';
import { PortalRenameReporterService } from '../services/portal-rename-reporter.service';

/**
 * Открытие приложения целиком: запрос Битрикса (поля формы, DOMAIN — в
 * адресе) → проверка → запись → ответ фрейму. Сервисы цепочки настоящие,
 * заглушены только база, Redis и сам Битрикс.
 */
const HOST = 'portal.bitrix24.ru';
const APP_URL = '/bitrix-marketplace/app';
const FORM = {
    AUTH_ID: 'at',
    REFRESH_ID: 'rt',
    AUTH_EXPIRES: '3600',
    member_id: 'member-1',
    APPLICATION_TOKEN: 'app-token',
    PLACEMENT: 'DEFAULT',
    status: 'L',
};
const CONNECTED = {
    id: BigInt(2),
    domain: HOST,
    memberId: 'member-1',
    install: { id: 'install-uuid' },
};

describe('открытие приложения по HTTP', () => {
    let app: INestApplication;
    let server: Server;

    const knownPortals = { find: jest.fn() };
    const bx = { getProfile: jest.fn() };
    const localApp = { onPortalInstalled: jest.fn() };
    const installs = {
        getApplicationToken: jest.fn(() => 'app-token'),
        upsertPortal: jest.fn(() =>
            Promise.resolve({ portal: { id: BigInt(2) }, created: false }),
        ),
        upsertInstall: jest.fn(() => Promise.resolve({ id: 'install-uuid' })),
    };

    beforeAll(async () => {
        const moduleRef = await Test.createTestingModule({
            controllers: [MarketplaceRouterController],
            providers: [
                MarketplaceRouterService,
                MarketplaceAppOpenService,
                MarketplaceRequestVerifierService,
                MarketplaceOpenTokenService,
                { provide: KnownPortalRepository, useValue: knownPortals },
                { provide: MarketplaceInstallRepository, useValue: installs },
                { provide: MarketplaceLocalAppService, useValue: localApp },
                { provide: MarketplaceBxClient, useValue: bx },
                {
                    provide: BitrixAuthServerClient,
                    useValue: {
                        findTokenOwner: () =>
                            Promise.resolve({
                                ok: true,
                                owner: {
                                    host: HOST,
                                    memberId: 'member-1',
                                    clientId: null,
                                },
                            }),
                    },
                },
                {
                    provide: MarketplaceSessionService,
                    useValue: {
                        openSession: () =>
                            Promise.resolve({
                                ok: true,
                                state: PortalSessionState.ACTIVE,
                                code: 'one-time-code',
                            }),
                    },
                },
                { provide: MarketplaceAppSecretsResolver, useValue: {} },
                { provide: PortalRenameReporterService, useValue: {} },
                { provide: MarketplaceComponentStateRepository, useValue: {} },
                { provide: ConfigService, useValue: { get: () => undefined } },
            ],
        }).compile();
        app = moduleRef.createNestApplication();
        await app.init();
        server = app.getHttpServer() as Server;
    });

    afterAll(() => app.close());
    beforeEach(() => jest.clearAllMocks());

    const open = (isAdmin: boolean) => {
        bx.getProfile.mockResolvedValue({ ok: true, id: '7', isAdmin });
        return request(server)
            .post(`${APP_URL}?DOMAIN=${HOST}`)
            .type('form')
            .send(FORM);
    };

    it('портал ещё не подключён, открыл сотрудник: страница с причиной, в базу ничего не пишем', async () => {
        knownPortals.find.mockResolvedValue(null);

        const response = await open(false).expect(200);

        expect(response.headers['content-type']).toContain('text/html');
        expect(response.text).toContain(
            'Подключить приложение может только администратор портала',
        );
        expect(installs.upsertPortal).not.toHaveBeenCalled();
        expect(installs.upsertInstall).not.toHaveBeenCalled();
    });

    it('подключает администратор: переход в кабинет, правила портала применены', async () => {
        knownPortals.find.mockResolvedValue(null);

        const response = await open(true).expect(302);

        const url = new URL(response.headers.location);
        expect(url.searchParams.get('state')).toBe('active');
        expect(url.searchParams.get('code')).toBe('one-time-code');
        expect(installs.upsertInstall).toHaveBeenCalledTimes(1);
        expect(localApp.onPortalInstalled).toHaveBeenCalledTimes(1);
    });

    it('обычное открытие сотрудником: переход в кабинет, режим портала не трогаем', async () => {
        knownPortals.find.mockResolvedValue(CONNECTED);

        await open(false).expect(302);

        expect(installs.upsertInstall).toHaveBeenCalledTimes(1);
        expect(localApp.onPortalInstalled).not.toHaveBeenCalled();
    });

    it('адрес открыли просто в браузере: об этом говорит кабинет', async () => {
        const response = await request(server).get(APP_URL).expect(302);

        const url = new URL(response.headers.location);
        expect(url.searchParams.get('state')).toBe('unauthorized');
        expect(url.searchParams.get('reason')).toBe('no_context');
        expect(knownPortals.find).not.toHaveBeenCalled();
    });
});
