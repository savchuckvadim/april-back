import 'reflect-metadata';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import {
    type AuthJwtPayload,
    AuthTokenService,
    PortalSessionGuard,
    Role,
} from '@lib/auth';
import { AUTH_OPTIONS } from '@lib/auth/config/auth.constants';
import {
    PORTAL_SESSION_ENFORCE_KEY,
    PORTAL_SESSION_VIEW_AS_KEY,
    type PortalSessionGuardMode,
} from '@lib/auth/portal-session/portal-session.const';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import { KonstructorInvoiceApiController } from '../controllers/konstructor-invoice-api.controller';
import { KonstructorInvoiceApiUseCase } from '../use-cases/invoice-api.use-case';
import { KonstructorInvoiceGenerateUseCase } from '../use-cases/invoice-generate.use-case';

/**
 * Ручки вкладки «Счета» пишут в журнал и в Битрикс от лица сервера: их
 * открывает только сессия портала из тела запроса, а действия закрыты для
 * режима «Смотреть как…».
 */
const DOMAIN = 'april-garant.bitrix24.ru';
const ID = '2f9d5c1e-7c3b-4d0a-9d52-4a2d6f5a1b10';

const SESSIONS: Record<string, AuthJwtPayload> = {
    'own-portal': {
        sub: `portal:${DOMAIN}:447`,
        login: `447@${DOMAIN}`,
        role: Role.CLIENT,
        domain: DOMAIN,
        bitrixUserId: '447',
        isAdmin: false,
    },
    'other-portal': {
        sub: 'portal:gsr.bitrix24.ru:9',
        login: '9@gsr.bitrix24.ru',
        role: Role.CLIENT,
        domain: 'gsr.bitrix24.ru',
        bitrixUserId: '9',
        isAdmin: false,
    },
};

const verify = (token: string): AuthJwtPayload => {
    const session = SESSIONS[token];
    if (!session) throw new Error('invalid');
    return session;
};

const listBody = (extra: Record<string, unknown> = {}) => ({
    domain: DOMAIN,
    dealId: 105819,
    ...extra,
});

const actionBody = (extra: Record<string, unknown> = {}) => ({
    domain: DOMAIN,
    dealId: 105819,
    requesterUserId: '447',
    ...extra,
});

describe('konstructor/invoices', () => {
    const useCase = {
        list: jest.fn(),
        cancel: jest.fn(),
        restore: jest.fn(),
        remove: jest.fn(),
    };
    const generateUseCase = { execute: jest.fn() };
    let app: INestApplication;

    const makeApp = async (
        guardMode: PortalSessionGuardMode,
    ): Promise<INestApplication> => {
        const moduleRef = await Test.createTestingModule({
            controllers: [KonstructorInvoiceApiController],
            providers: [
                PortalSessionGuard,
                { provide: KonstructorInvoiceApiUseCase, useValue: useCase },
                {
                    provide: KonstructorInvoiceGenerateUseCase,
                    useValue: generateUseCase,
                },
                { provide: AuthTokenService, useValue: { verify } },
                {
                    provide: AUTH_OPTIONS,
                    useValue: {
                        enabled: false,
                        portalSession: { guardMode },
                    },
                },
            ],
        }).compile();
        const created = moduleRef.createNestApplication();
        created.useGlobalPipes(createGlobalValidationPipe());
        await created.init();
        return created;
    };

    beforeAll(async () => {
        app = await makeApp('enforce');
    });

    afterAll(async () => {
        await app.close();
    });

    beforeEach(() => {
        Object.values(useCase).forEach(fn => fn.mockReset());
    });

    const post = (url: string, payload: unknown, token?: string) => {
        const call = request(app.getHttpServer() as App)
            .post(url)
            .send(payload as object);
        return token ? call.set('Authorization', `Bearer ${token}`) : call;
    };

    describe('guard сессии не зависит от режима окружения', () => {
        const proto = KonstructorInvoiceApiController.prototype;

        it.each(['list', 'cancel', 'restore', 'remove'] as const)(
            '%s: метка «проверять всегда» (enforce) стоит',
            method => {
                expect(
                    Reflect.getMetadata(
                        PORTAL_SESSION_ENFORCE_KEY,
                        proto[method],
                    ),
                ).toBe(true);
            },
        );

        it.each(['cancel', 'restore', 'remove'] as const)(
            '%s: «Смотреть как…» закрыт',
            method => {
                expect(
                    Reflect.getMetadata(
                        PORTAL_SESSION_VIEW_AS_KEY,
                        proto[method],
                    ),
                ).toBe(false);
            },
        );

        it('режим report: без сессии все четыре ручки отвечают 401, а не пропускают', async () => {
            const reportApp = await makeApp('report');
            const anonymous = (url: string, payload: unknown) =>
                request(reportApp.getHttpServer() as App)
                    .post(url)
                    .send(payload as object);

            await anonymous('/konstructor/invoices/list', listBody()).expect(
                401,
            );
            for (const action of ['cancel', 'restore', 'remove']) {
                await anonymous(
                    `/konstructor/invoices/${ID}/${action}`,
                    actionBody(),
                ).expect(401);
            }
            expect(useCase.list).not.toHaveBeenCalled();
            expect(useCase.cancel).not.toHaveBeenCalled();
            expect(useCase.restore).not.toHaveBeenCalled();
            expect(useCase.remove).not.toHaveBeenCalled();
            await reportApp.close();
        });
    });

    describe('POST konstructor/invoices/list', () => {
        it('сессия своего портала: 200, use-case получает тело', async () => {
            useCase.list.mockResolvedValue({ items: [] });

            const response = await post(
                '/konstructor/invoices/list',
                listBody({ variantSmartId: 5231 }),
                'own-portal',
            ).expect(200);

            expect(response.body).toEqual({ items: [] });
            expect(useCase.list).toHaveBeenCalledWith(
                expect.objectContaining({
                    domain: DOMAIN,
                    dealId: 105819,
                    variantSmartId: 5231,
                }),
            );
        });

        it('без токена: 401', async () => {
            await post('/konstructor/invoices/list', listBody()).expect(401);
            expect(useCase.list).not.toHaveBeenCalled();
        });

        it('сессия другого портала: 403', async () => {
            await post(
                '/konstructor/invoices/list',
                listBody(),
                'other-portal',
            ).expect(403);
            expect(useCase.list).not.toHaveBeenCalled();
        });

        it.each([
            ['нет сделки', { domain: DOMAIN }],
            ['сделка 0', listBody({ dealId: 0 })],
            ['вариант не число', listBody({ variantSmartId: 'abc' })],
        ])('%s: 400', async (_label, payload) => {
            await post(
                '/konstructor/invoices/list',
                payload,
                'own-portal',
            ).expect(400);
            expect(useCase.list).not.toHaveBeenCalled();
        });
    });

    describe.each([
        ['cancel', 'cancel'],
        ['restore', 'restore'],
        ['remove', 'remove'],
    ] as const)('POST konstructor/invoices/:id/%s', (path, method) => {
        const url = `/konstructor/invoices/${ID}/${path}`;

        it('сессия своего портала: 200, id и тело доходят до use-case', async () => {
            useCase[method].mockResolvedValue({ removed: true });

            await post(url, actionBody(), 'own-portal').expect(200);

            expect(useCase[method]).toHaveBeenCalledWith(
                ID,
                expect.objectContaining({
                    domain: DOMAIN,
                    dealId: 105819,
                    requesterUserId: '447',
                }),
                // автор действия идёт из сессии, а не из тела
                '447',
            );
        });

        it('без токена: 401', async () => {
            await post(url, actionBody()).expect(401);
            expect(useCase[method]).not.toHaveBeenCalled();
        });

        it('чужой requesterUserId («Смотреть как…» на записи закрыт): 403', async () => {
            await post(
                url,
                actionBody({ requesterUserId: '9' }),
                'own-portal',
            ).expect(403);
            expect(useCase[method]).not.toHaveBeenCalled();
        });

        it('сессия другого портала: 403', async () => {
            await post(url, actionBody(), 'other-portal').expect(403);
            expect(useCase[method]).not.toHaveBeenCalled();
        });

        it('id не uuid: 400', async () => {
            await post(
                `/konstructor/invoices/not-a-uuid/${path}`,
                actionBody(),
                'own-portal',
            ).expect(400);
            expect(useCase[method]).not.toHaveBeenCalled();
        });

        it('нет requesterUserId: 400', async () => {
            await post(
                url,
                { domain: DOMAIN, dealId: 105819 },
                'own-portal',
            ).expect(400);
            expect(useCase[method]).not.toHaveBeenCalled();
        });
    });
});
