import 'reflect-metadata';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { type AuthJwtPayload, AuthTokenService, Role } from '@lib/auth';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import { GlobalExceptionFilter } from '@lib/core/filters/global-exception.filter';
import { ResponseInterceptor } from '@lib/core/interceptors/response.interceptor';
import { APRIL_INTERNAL_KEY_HEADER } from '@lib/core/internal-key';
import { AppCacheController } from '../controllers/app-cache.controller';
import { AppCacheService } from '../services/app-cache.service';
import { APP_CACHE_FRAME_REJECTIONS } from '../access/app-cache-access.const';

/**
 * Ручки /app-cache/* через HTTP с настоящими фильтром, интерцептором и
 * ValidationPipe приложения. Токены подменены: строка Bearer → payload.
 * Сервис кэша — мок: проверяем, дошёл ли запрос до него.
 */
const DOMAIN = 'april-garant.bitrix24.ru';
const OTHER_DOMAIN = 'gsr.bitrix24.ru';
const USER = '447';
const INTERNAL_KEY = 'test-internal-key';

const SESSION: AuthJwtPayload = {
    sub: `portal:${DOMAIN}:${USER}`,
    login: `${USER}@${DOMAIN}`,
    role: Role.CLIENT,
    domain: DOMAIN,
    bitrixUserId: USER,
    isAdmin: false,
};

const TOKENS: Record<string, AuthJwtPayload> = {
    session: SESSION,
    'session-no-owner': { sub: 'portal:x', login: 'x', role: Role.CLIENT },
    super: { sub: 'admin', login: 'admin', role: Role.SUPER_USER },
    service: { sub: 'bot', login: 'bot', role: Role.SERVICE },
};

const OWN = {
    app: 'konstructor',
    domain: DOMAIN,
    key: 'document-provider',
    bxUserId: 447,
};

const ENV_KEYS = [
    'APRIL_INTERNAL_API_KEY',
    'APRIL_INTERNAL_GUARD_MODE',
    'PORTAL_SESSION_GUARD_MODE',
    'AUTH_ENABLED',
] as const;

describe('/app-cache: доступ', () => {
    const service = {
        list: jest.fn(),
        getEntry: jest.fn(),
        set: jest.fn(),
        delete: jest.fn(),
        deleteById: jest.fn(),
        reset: jest.fn(),
        purgeExpired: jest.fn(),
    };
    const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string>> = {};
    let app: INestApplication;

    beforeAll(async () => {
        for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
        const moduleRef = await Test.createTestingModule({
            controllers: [AppCacheController],
            providers: [
                { provide: AppCacheService, useValue: service },
                {
                    provide: AuthTokenService,
                    useValue: {
                        verify: (token: string): AuthJwtPayload => {
                            const payload = TOKENS[token];
                            if (!payload) throw new Error('bad token');
                            return payload;
                        },
                    },
                },
            ],
        }).compile();
        app = moduleRef.createNestApplication();
        app.useGlobalInterceptors(new ResponseInterceptor());
        app.useGlobalFilters(new GlobalExceptionFilter());
        app.useGlobalPipes(createGlobalValidationPipe());
        await app.init();
    });

    afterAll(async () => {
        for (const key of ENV_KEYS) {
            if (savedEnv[key] === undefined) delete process.env[key];
            else process.env[key] = savedEnv[key];
        }
        await app.close();
    });

    beforeEach(() => {
        for (const key of ENV_KEYS) delete process.env[key];
        process.env.APRIL_INTERNAL_API_KEY = INTERNAL_KEY;
        service.list.mockReset().mockResolvedValue({ items: [], total: 0 });
        service.getEntry.mockReset().mockResolvedValue({ id: 'e1', data: {} });
        service.set.mockReset().mockResolvedValue({
            id: 'e1',
            checksum: 'c',
            expiredAt: null,
        });
        service.delete.mockReset().mockResolvedValue(true);
        service.deleteById.mockReset().mockResolvedValue(true);
        service.reset.mockReset().mockResolvedValue({
            deletedDb: 0,
            deletedRedis: 0,
        });
        service.purgeExpired.mockReset().mockResolvedValue(0);
    });

    const post = (
        route: string,
        body: Record<string, unknown>,
        auth: { bearer?: string; key?: string } = {},
    ) => {
        const req = request(app.getHttpServer() as App).post(
            `/app-cache/${route}`,
        );
        if (auth.bearer) req.set('Authorization', `Bearer ${auth.bearer}`);
        if (auth.key !== undefined)
            req.set(APRIL_INTERNAL_KEY_HEADER, auth.key);
        return req.send(body);
    };

    const nothingCalled = () => {
        for (const fn of Object.values(service)) {
            expect(fn).not.toHaveBeenCalled();
        }
    };

    const ROUTES: Array<[string, Record<string, unknown>]> = [
        ['list', { app: 'konstructor' }],
        ['entry', OWN],
        ['set', { ...OWN, data: { providerId: 'p1' } }],
        ['delete', OWN],
        ['reset', { app: 'airtime', domain: DOMAIN }],
        ['purge-expired', {}],
    ];

    describe('без доступа', () => {
        it.each(ROUTES)('%s без токена и ключа — 401', async (route, body) => {
            const res = await post(route, body);
            expect(res.status).toBe(401);
            expect(res.body).toMatchObject({ resultCode: 1 });
            nothingCalled();
        });

        it.each(ROUTES)(
            '%s с невалидным токеном — 401',
            async (route, body) => {
                const res = await post(route, body, { bearer: 'forged' });
                expect(res.status).toBe(401);
                nothingCalled();
            },
        );

        it('выключатели окружения ручки не открывают', async () => {
            process.env.AUTH_ENABLED = 'false';
            process.env.PORTAL_SESSION_GUARD_MODE = 'off';
            process.env.APRIL_INTERNAL_GUARD_MODE = 'off';
            const res = await post('entry', OWN);
            expect(res.status).toBe(401);
            nothingCalled();
        });
    });

    describe('сессия портала', () => {
        it('читает свою настройку', async () => {
            const res = await post('entry', OWN, { bearer: 'session' });
            expect(res.status).toBe(200);
            expect(res.body).toMatchObject({
                resultCode: 0,
                data: { id: 'e1' },
            });
            expect(service.getEntry).toHaveBeenCalledWith(
                expect.objectContaining(OWN),
            );
        });

        it('пишет свою настройку', async () => {
            const res = await post(
                'set',
                { ...OWN, data: { providerId: 'p1' } },
                { bearer: 'session' },
            );
            expect(res.status).toBe(200);
            expect(service.set).toHaveBeenCalledWith(
                expect.objectContaining({ ...OWN, data: { providerId: 'p1' } }),
            );
        });

        it('удаляет свою настройку по адресу', async () => {
            const res = await post('delete', OWN, { bearer: 'session' });
            expect(res.status).toBe(200);
            expect(res.body).toEqual({
                resultCode: 0,
                data: { deleted: true },
            });
            expect(service.delete).toHaveBeenCalledWith({
                app: OWN.app,
                domain: OWN.domain,
                key: OWN.key,
                bxUserId: OWN.bxUserId,
            });
        });

        it('bxUserId строкой и домен в другом регистре — своя настройка', async () => {
            const res = await post(
                'entry',
                { ...OWN, bxUserId: USER, domain: DOMAIN.toUpperCase() },
                { bearer: 'session' },
            );
            expect(res.status).toBe(200);
        });

        it.each<
            [
                string,
                Record<string, unknown>,
                keyof typeof APP_CACHE_FRAME_REJECTIONS,
            ]
        >([
            [
                'чужой портал',
                { ...OWN, domain: OTHER_DOMAIN },
                'domainMismatch',
            ],
            ['без домена', { ...OWN, domain: undefined }, 'domainMismatch'],
            [
                'домен не строкой',
                { ...OWN, domain: [DOMAIN] },
                'domainMismatch',
            ],
            ['чужой пользователь', { ...OWN, bxUserId: 1 }, 'userMismatch'],
            ['портальная запись (0)', { ...OWN, bxUserId: 0 }, 'userMismatch'],
            [
                'без пользователя',
                { ...OWN, bxUserId: undefined },
                'userMismatch',
            ],
            [
                'пользователь массивом',
                { ...OWN, bxUserId: [447] },
                'userMismatch',
            ],
            [
                'пользователь дробью',
                { ...OWN, bxUserId: 447.5 },
                'userMismatch',
            ],
            ['чужое пространство', { ...OWN, app: 'airtime' }, 'foreignApp'],
            ['без пространства', { ...OWN, app: undefined }, 'foreignApp'],
            ['по id', { id: 'e1' }, 'byId'],
            ['по id вместе с адресом', { ...OWN, id: 'e1' }, 'byId'],
        ])('entry: %s — 403', async (_name, body, reason) => {
            const res = await post('entry', body, { bearer: 'session' });
            expect(res.status).toBe(403);
            expect(res.body).toMatchObject({
                message: APP_CACHE_FRAME_REJECTIONS[reason],
            });
            nothingCalled();
        });

        it.each(['set', 'delete'])('%s чужого портала — 403', async route => {
            const res = await post(
                route,
                { ...OWN, domain: OTHER_DOMAIN, data: { x: 1 } },
                { bearer: 'session' },
            );
            expect(res.status).toBe(403);
            nothingCalled();
        });

        it('delete по id — 403', async () => {
            const res = await post(
                'delete',
                { id: 'e1' },
                { bearer: 'session' },
            );
            expect(res.status).toBe(403);
            nothingCalled();
        });

        it('сессия без домена и пользователя — 403', async () => {
            const res = await post('entry', OWN, {
                bearer: 'session-no-owner',
            });
            expect(res.status).toBe(403);
            expect(res.body).toMatchObject({
                message: APP_CACHE_FRAME_REJECTIONS.noSessionOwner,
            });
            nothingCalled();
        });

        it.each([
            ['list', { domain: DOMAIN }],
            ['reset', { domain: DOMAIN }],
            ['purge-expired', {}],
        ])('служебная ручка %s — 403', async (route, body) => {
            const res = await post(route, body, { bearer: 'session' });
            expect(res.status).toBe(403);
            nothingCalled();
        });
    });

    describe('служебный доступ', () => {
        it.each(ROUTES)('%s суперпользователю — 200', async (route, body) => {
            const res = await post(route, body, { bearer: 'super' });
            expect(res.status).toBe(200);
            expect(res.body).toMatchObject({ resultCode: 0 });
        });

        it('суперпользователь читает и удаляет по id', async () => {
            const entry = await post(
                'entry',
                { id: 'e1' },
                { bearer: 'super' },
            );
            expect(entry.status).toBe(200);
            const removed = await post(
                'delete',
                { id: 'e1' },
                { bearer: 'super' },
            );
            expect(removed.status).toBe(200);
            expect(service.deleteById).toHaveBeenCalledWith('e1');
        });

        it.each(ROUTES)('%s со служебным ключом — 200', async (route, body) => {
            const res = await post(route, body, { key: INTERNAL_KEY });
            expect(res.status).toBe(200);
        });

        it('неверный ключ — 403', async () => {
            const res = await post('list', {}, { key: 'wrong' });
            expect(res.status).toBe(403);
            nothingCalled();
        });

        it('ключ на сервере не задан — ключ не подходит никому', async () => {
            delete process.env.APRIL_INTERNAL_API_KEY;
            const res = await post('list', {}, { key: INTERNAL_KEY });
            expect(res.status).toBe(403);
            nothingCalled();
        });

        it('неверный ключ не мешает токену суперпользователя', async () => {
            const res = await post(
                'list',
                {},
                { key: 'wrong', bearer: 'super' },
            );
            expect(res.status).toBe(200);
        });

        it('машинный токен (role=service) — 403', async () => {
            const res = await post('list', {}, { bearer: 'service' });
            expect(res.status).toBe(403);
            nothingCalled();
        });
    });
});
