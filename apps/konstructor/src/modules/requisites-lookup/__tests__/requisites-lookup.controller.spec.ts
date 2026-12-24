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
import { PORTAL_SESSION_ENFORCE_KEY } from '@lib/auth/portal-session/portal-session.const';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import { RequisitesLookupController } from '../controllers/requisites-lookup.controller';
import { RequisitesLookupUseCase } from '../use-cases/requisites-lookup.use-case';

const DOMAIN = 'april-garant.bitrix24.ru';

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

describe('konstructor/requisites', () => {
    const useCase = { lookup: jest.fn(), bank: jest.fn() };
    let app: INestApplication;

    beforeAll(async () => {
        const moduleRef = await Test.createTestingModule({
            controllers: [RequisitesLookupController],
            providers: [
                PortalSessionGuard,
                { provide: RequisitesLookupUseCase, useValue: useCase },
                { provide: AuthTokenService, useValue: { verify } },
                {
                    provide: AUTH_OPTIONS,
                    useValue: {
                        enabled: false,
                        portalSession: { guardMode: 'enforce' },
                    },
                },
            ],
        }).compile();
        app = moduleRef.createNestApplication();
        app.useGlobalPipes(createGlobalValidationPipe());
        await app.init();
    });

    afterAll(async () => {
        await app.close();
    });

    beforeEach(() => {
        useCase.lookup.mockReset().mockResolvedValue({ items: [] });
        useCase.bank.mockReset().mockResolvedValue({ bank: null });
    });

    const post = (url: string, payload: unknown, token?: string) => {
        const call = request(app.getHttpServer() as App)
            .post(url)
            .send(payload as object);
        return token ? call.set('Authorization', `Bearer ${token}`) : call;
    };

    it.each(['lookup', 'bank'] as const)(
        'метаданные enforce стоят на ручке %s',
        name => {
            const handler = RequisitesLookupController.prototype[name];
            expect(
                Reflect.getMetadata(PORTAL_SESSION_ENFORCE_KEY, handler),
            ).toBe(true);
        },
    );

    it.each([
        ['lookup', { domain: DOMAIN, inn: '7719402047' }],
        ['bank', { domain: DOMAIN, bic: '044525225' }],
    ])('%s без токена: 401', async (path, body) => {
        const res = await post(`/konstructor/requisites/${path}`, body);
        expect(res.status).toBe(401);
        expect(useCase.lookup).not.toHaveBeenCalled();
        expect(useCase.bank).not.toHaveBeenCalled();
    });

    it.each([
        ['lookup', { domain: DOMAIN, inn: '7719402047' }],
        ['bank', { domain: DOMAIN, bic: '044525225' }],
    ])('%s с токеном чужого портала: 403', async (path, body) => {
        const res = await post(
            `/konstructor/requisites/${path}`,
            body,
            'other-portal',
        );
        expect(res.status).toBe(403);
    });

    it('lookup по ИНН: 200 и вызов use-case', async () => {
        const res = await post(
            '/konstructor/requisites/lookup',
            { domain: DOMAIN, inn: '7719402047', kpp: '771901001' },
            'own-portal',
        );
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ items: [] });
        expect(useCase.lookup).toHaveBeenCalledWith(
            { domain: DOMAIN, inn: '7719402047', kpp: '771901001' },
            '447',
        );
    });

    it('lookup по одному ОГРН проходит проверку тела', async () => {
        const res = await post(
            '/konstructor/requisites/lookup',
            { domain: DOMAIN, ogrn: '1157746123456' },
            'own-portal',
        );
        expect(res.status).toBe(200);
    });

    it('lookup без ИНН и ОГРН доходит до use-case: пустые значения проверяет он', async () => {
        const res = await post(
            '/konstructor/requisites/lookup',
            { domain: DOMAIN },
            'own-portal',
        );
        expect(res.status).toBe(200);
        expect(useCase.lookup).toHaveBeenCalledWith({ domain: DOMAIN }, '447');
    });

    it('lookup с ИНН длиннее 32 знаков: 400 валидации', async () => {
        const res = await post(
            '/konstructor/requisites/lookup',
            { domain: DOMAIN, inn: '1'.repeat(40) },
            'own-portal',
        );
        expect(res.status).toBe(400);
        expect(useCase.lookup).not.toHaveBeenCalled();
    });

    it('bank: 200 и вызов use-case', async () => {
        const res = await post(
            '/konstructor/requisites/bank',
            { domain: DOMAIN, bic: '044525225' },
            'own-portal',
        );
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ bank: null });
    });
});
