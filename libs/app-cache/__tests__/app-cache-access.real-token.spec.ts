import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import {
    AUTH_OPTIONS,
    AuthModule,
    type AuthModuleOptions,
    AuthTokenService,
    type AuthUser,
    Role,
} from '@lib/auth';
import { APP_CACHE_DEV_SECRET_ERROR } from '../access/app-cache-access.const';
import {
    type AppCacheTestApp,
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
 * Настоящие AuthModule.forIssuer и AuthTokenService: подпись, проверка и
 * опции читаются из окружения так же, как в приложении. Окружение задаётся
 * ДО сборки модуля — фабрика AUTH_OPTIONS читает его на этапе DI.
 */
const SECRET = 'unit-test-app-cache-secret';

/** Пользователь сессии в форме PortalSessionService.open. */
const sessionUser = (domain = DOMAIN): AuthUser => ({
    sub: `portal:${domain}:${USER}`,
    login: `${USER}@${domain}`,
    role: Role.CLIENT,
    domain,
    bitrixUserId: USER,
    isAdmin: false,
});

const SUPER_USER: AuthUser = {
    sub: 'admin',
    login: 'admin',
    role: Role.SUPER_USER,
};

describe('/app-cache: настоящие токены', () => {
    const service = createServiceMock();
    let env: EnvSnapshot;
    let built: AppCacheTestApp | null = null;
    let errorLog: jest.SpyInstance;

    /** Сборка с текущим окружением; секрет из окружения или явный. */
    const build = async (secret?: string) => {
        built = await createAppCacheApp(service, {
            imports: [
                AuthModule.forIssuer(secret ? { jwt: { secret } } : undefined),
            ],
        });
        const tokens = built.moduleRef.get(AuthTokenService);
        return {
            post: postTo(built.app),
            sign: (user: AuthUser) => tokens.sign(user),
            options: built.moduleRef.get<AuthModuleOptions>(AUTH_OPTIONS),
        };
    };

    beforeAll(() => {
        env = saveEnv();
    });

    afterAll(() => {
        restoreEnv(env);
    });

    beforeEach(() => {
        restoreEnv(env);
        process.env.NODE_ENV = 'test';
        delete process.env.AUTH_JWT_SECRET;
        delete process.env.APP_SECRET_KEY;
        process.env.APRIL_INTERNAL_API_KEY = INTERNAL_KEY;
        resetServiceMock(service);
        errorLog = jest
            .spyOn(Logger.prototype, 'error')
            .mockImplementation(() => undefined);
    });

    afterEach(async () => {
        errorLog.mockRestore();
        await built?.app.close();
        built = null;
    });

    it('выключатели окружения ручки не открывают', async () => {
        process.env.AUTH_ENABLED = 'false';
        process.env.PORTAL_SESSION_GUARD_MODE = 'off';
        process.env.APRIL_INTERNAL_GUARD_MODE = 'off';
        const { post, sign, options } = await build(SECRET);
        // выключатели действительно применились к сборке
        expect(options.enabled).toBe(false);
        expect(options.portalSession.guardMode).toBe('off');

        const anonymous = await post('entry', OWN);
        expect(anonymous.status).toBe(401);
        const foreign = await post(
            'entry',
            { ...OWN, domain: OTHER_DOMAIN },
            { bearer: sign(sessionUser()) },
        );
        expect(foreign.status).toBe(403);
        const serviceRoute = await post(
            'list',
            {},
            { bearer: sign(sessionUser()) },
        );
        expect(serviceRoute.status).toBe(403);
        expectNothingCalled(service);
    });

    it('сессия в форме PortalSessionService.open читает и пишет своё', async () => {
        const { post, sign } = await build(SECRET);
        const bearer = sign(sessionUser());

        const read = await post('entry', OWN, { bearer });
        expect(read.status).toBe(200);
        const write = await post(
            'set',
            { ...OWN, key: 'offer-pdf', data: { format: 'a4' } },
            { bearer },
        );
        expect(write.status).toBe(200);
        expect(service.set).toHaveBeenCalledWith(
            expect.objectContaining({ key: 'offer-pdf', bxUserId: 447 }),
        );
    });

    it('домен в токене в верхнем регистре — своя настройка', async () => {
        const { post, sign } = await build(SECRET);
        const bearer = sign(sessionUser(DOMAIN.toUpperCase()));
        const res = await post('entry', OWN, { bearer });
        expect(res.status).toBe(200);
    });

    it('схема bearer в нижнем регистре', async () => {
        const { post, sign } = await build(SECRET);
        const res = await post('entry', OWN, {
            authorization: `bearer ${sign(sessionUser())}`,
        });
        expect(res.status).toBe(200);
    });

    it('токен, подписанный другим секретом, — 401', async () => {
        const other = await build('another-secret');
        const forged = other.sign(SUPER_USER);
        await built?.app.close();

        const { post } = await build(SECRET);
        const res = await post('list', {}, { bearer: forged });
        expect(res.status).toBe(401);
        expectNothingCalled(service);
    });

    it('суперпользователь с настоящим секретом на проде — 200', async () => {
        process.env.NODE_ENV = 'production';
        process.env.AUTH_JWT_SECRET = SECRET;
        const { post, sign } = await build();
        const res = await post('list', {}, { bearer: sign(SUPER_USER) });
        expect(res.status).toBe(200);
        expect(errorLog).not.toHaveBeenCalled();
    });

    describe('прод с запасным секретом разработки', () => {
        beforeEach(() => {
            process.env.NODE_ENV = 'production';
        });

        it('токен суперпользователя не пускается, причина в журнале один раз', async () => {
            const { post, sign, options } = await build();
            const bearer = sign(SUPER_USER);

            const first = await post('list', {}, { bearer });
            const second = await post('reset', {}, { bearer });
            expect(first.status).toBe(403);
            expect(second.status).toBe(403);
            expectNothingCalled(service);

            const calls = errorLog.mock.calls as unknown[][];
            const lines = calls.map(call => String(call[0]));
            expect(lines).toEqual([APP_CACHE_DEV_SECRET_ERROR]);
            expect(lines.join(' ')).not.toContain(options.jwt.secret);
        });

        it('служебный ключ и сессия портала работают как прежде', async () => {
            const { post, sign } = await build();
            const byKey = await post('list', {}, { key: INTERNAL_KEY });
            expect(byKey.status).toBe(200);
            const own = await post('entry', OWN, {
                bearer: sign(sessionUser()),
            });
            expect(own.status).toBe(200);
        });
    });

    it('запасной секрет вне прода — суперпользователь проходит, журнал молчит', async () => {
        process.env.NODE_ENV = 'development';
        const { post, sign } = await build();
        const res = await post('list', {}, { bearer: sign(SUPER_USER) });
        expect(res.status).toBe(200);
        expect(errorLog).not.toHaveBeenCalled();
    });
});
