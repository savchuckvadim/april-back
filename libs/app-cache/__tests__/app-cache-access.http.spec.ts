import 'reflect-metadata';
import { type INestApplication } from '@nestjs/common';
import {
    AUTH_OPTIONS,
    type AuthJwtPayload,
    AuthTokenService,
    Role,
} from '@lib/auth';
import {
    APP_CACHE_FRAME_DATA_MAX_BYTES,
    APP_CACHE_FRAME_REJECTIONS,
    type AppCacheFrameRejection,
} from '../access/app-cache-access.const';
import {
    createAppCacheApp,
    createServiceMock,
    DOMAIN,
    expectNothingCalled,
    INTERNAL_KEY,
    OTHER_DOMAIN,
    OWN,
    postTo,
    resetServiceMock,
    restoreEnv,
    saveEnv,
    USER,
    type EnvSnapshot,
} from './app-cache-access.fixture';

/**
 * Правила доступа /app-cache/* через HTTP. Токены подменены: строка
 * Bearer → payload (настоящая подпись — app-cache-access.real-token.spec).
 */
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

const ROUTES: Array<[string, Record<string, unknown>]> = [
    ['list', { app: 'konstructor' }],
    ['entry', OWN],
    ['set', { ...OWN, data: { providerId: 'p1' } }],
    ['delete', OWN],
    ['reset', { app: 'airtime', domain: DOMAIN }],
    ['purge-expired', {}],
];

describe('/app-cache: доступ', () => {
    const service = createServiceMock();
    let env: EnvSnapshot;
    let app: INestApplication;
    let post: ReturnType<typeof postTo>;

    beforeAll(async () => {
        env = saveEnv();
        ({ app } = await createAppCacheApp(service, {
            providers: [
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
                {
                    provide: AUTH_OPTIONS,
                    useValue: { jwt: { secret: 'unit-test-secret' } },
                },
            ],
        }));
        post = postTo(app);
    });

    afterAll(async () => {
        restoreEnv(env);
        await app.close();
    });

    beforeEach(() => {
        process.env.APRIL_INTERNAL_API_KEY = INTERNAL_KEY;
        resetServiceMock(service);
    });

    describe('без доступа', () => {
        it.each(ROUTES)('%s без токена и ключа — 401', async (route, body) => {
            const res = await post(route, body);
            expect(res.status).toBe(401);
            expect(res.body).toMatchObject({ resultCode: 1 });
            expectNothingCalled(service);
        });

        it.each(ROUTES)(
            '%s с невалидным токеном — 401',
            async (route, body) => {
                const res = await post(route, body, { bearer: 'forged' });
                expect(res.status).toBe(401);
                expectNothingCalled(service);
            },
        );

        it('пустой служебный ключ без Bearer — ключа нет, 401', async () => {
            const res = await post('list', {}, { key: '' });
            expect(res.status).toBe(401);
            expectNothingCalled(service);
        });

        it('Authorization без схемы Bearer — 401', async () => {
            const res = await post('entry', OWN, { authorization: 'session' });
            expect(res.status).toBe(401);
            expectNothingCalled(service);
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

        it.each(['document-provider', 'offer-pdf', 'composition-view'])(
            'пишет свою настройку %s',
            async key => {
                const res = await post(
                    'set',
                    { ...OWN, key, data: { providerId: 'p1' } },
                    { bearer: 'session' },
                );
                expect(res.status).toBe(200);
                expect(service.set).toHaveBeenCalledWith(
                    expect.objectContaining({ ...OWN, key }),
                );
            },
        );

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

        it('схема bearer в нижнем регистре — своя настройка', async () => {
            const res = await post('entry', OWN, {
                authorization: 'bearer session',
            });
            expect(res.status).toBe(200);
        });

        it('id: null — «нет поля», адрес как обычно', async () => {
            const res = await post(
                'entry',
                { ...OWN, id: null },
                { bearer: 'session' },
            );
            expect(res.status).toBe(200);
        });

        it('служебные поля null — «нет поля»', async () => {
            const res = await post(
                'set',
                {
                    ...OWN,
                    data: { providerId: 'p1' },
                    ttlSeconds: null,
                    group: null,
                    tags: null,
                    meta: null,
                },
                { bearer: 'session' },
            );
            expect(res.status).toBe(200);
        });

        it.each<[string, Record<string, unknown>, AppCacheFrameRejection]>([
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
            [
                'пространство-свойство Object',
                { ...OWN, app: 'constructor' },
                'foreignApp',
            ],
            ['без пространства', { ...OWN, app: undefined }, 'foreignApp'],
            [
                'неизвестный ключ',
                { ...OWN, key: 'composition-view-2' },
                'foreignKey',
            ],
            ['ключ не строкой', { ...OWN, key: ['offer-pdf'] }, 'foreignKey'],
            ['по id', { id: 'e1' }, 'byId'],
            ['по id вместе с адресом', { ...OWN, id: 'e1' }, 'byId'],
            ['id пустой строкой', { ...OWN, id: '' }, 'byId'],
        ])('entry: %s — 403', async (_name, body, reason) => {
            const res = await post('entry', body, { bearer: 'session' });
            expect(res.status).toBe(403);
            expect(res.body).toMatchObject({
                message: APP_CACHE_FRAME_REJECTIONS[reason],
            });
            expectNothingCalled(service);
        });

        it.each([
            ['ttlSeconds', 60],
            ['group', 'closed-sales'],
            ['tags', ['x']],
            ['meta', { a: 1 }],
        ])('set с полем %s — 403', async (field, value) => {
            const res = await post(
                'set',
                { ...OWN, data: { providerId: 'p1' }, [field]: value },
                { bearer: 'session' },
            );
            expect(res.status).toBe(403);
            expect(res.body).toMatchObject({
                message: APP_CACHE_FRAME_REJECTIONS.serverFields,
            });
            expectNothingCalled(service);
        });

        it('set больше предела — 413', async () => {
            const res = await post(
                'set',
                { ...OWN, data: 'x'.repeat(APP_CACHE_FRAME_DATA_MAX_BYTES) },
                { bearer: 'session' },
            );
            expect(res.status).toBe(413);
            expect(res.body).toMatchObject({
                message: APP_CACHE_FRAME_REJECTIONS.dataTooLarge,
            });
            expectNothingCalled(service);
        });

        it('set ровно в предел — проходит', async () => {
            // строка JSON — со своими кавычками
            const data = 'x'.repeat(APP_CACHE_FRAME_DATA_MAX_BYTES - 2);
            const res = await post(
                'set',
                { ...OWN, data },
                { bearer: 'session' },
            );
            expect(res.status).toBe(200);
        });

        it('предел считается в байтах UTF-8', async () => {
            // кириллица — 2 байта на знак: знаков вдвое меньше предела
            const data = 'я'.repeat(APP_CACHE_FRAME_DATA_MAX_BYTES / 2);
            const res = await post(
                'set',
                { ...OWN, data },
                { bearer: 'session' },
            );
            expect(res.status).toBe(413);
        });

        it.each(['set', 'delete'])('%s чужого портала — 403', async route => {
            const res = await post(
                route,
                { ...OWN, domain: OTHER_DOMAIN, data: { x: 1 } },
                { bearer: 'session' },
            );
            expect(res.status).toBe(403);
            expectNothingCalled(service);
        });

        it('delete по id — 403', async () => {
            const res = await post(
                'delete',
                { id: 'e1' },
                { bearer: 'session' },
            );
            expect(res.status).toBe(403);
            expectNothingCalled(service);
        });

        it('сессия без домена и пользователя — 403', async () => {
            const res = await post('entry', OWN, {
                bearer: 'session-no-owner',
            });
            expect(res.status).toBe(403);
            expect(res.body).toMatchObject({
                message: APP_CACHE_FRAME_REJECTIONS.noSessionOwner,
            });
            expectNothingCalled(service);
        });

        it.each([
            ['list', { domain: DOMAIN }],
            ['reset', { domain: DOMAIN }],
            ['purge-expired', {}],
        ])('служебная ручка %s — 403', async (route, body) => {
            const res = await post(route, body, { bearer: 'session' });
            expect(res.status).toBe(403);
            expectNothingCalled(service);
        });
    });

    describe('служебный доступ', () => {
        it.each(ROUTES)('%s суперпользователю — 200', async (route, body) => {
            const res = await post(route, body, { bearer: 'super' });
            expect(res.status).toBe(200);
            expect(res.body).toMatchObject({ resultCode: 0 });
        });

        it('суперпользователь читает и удаляет по id, пишет с полями сервера', async () => {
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
            const written = await post(
                'set',
                { ...OWN, key: 'any', data: 1, ttlSeconds: 60, group: 'g' },
                { bearer: 'super' },
            );
            expect(written.status).toBe(200);
        });

        it.each(ROUTES)('%s со служебным ключом — 200', async (route, body) => {
            const res = await post(route, body, { key: INTERNAL_KEY });
            expect(res.status).toBe(200);
        });

        it('неверный ключ — 403', async () => {
            const res = await post('list', {}, { key: 'wrong' });
            expect(res.status).toBe(403);
            expectNothingCalled(service);
        });

        it('ключ на сервере не задан — ключ не подходит никому', async () => {
            delete process.env.APRIL_INTERNAL_API_KEY;
            const res = await post('list', {}, { key: INTERNAL_KEY });
            expect(res.status).toBe(403);
            expectNothingCalled(service);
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
            expectNothingCalled(service);
        });
    });
});
