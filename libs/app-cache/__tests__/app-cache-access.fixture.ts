import 'reflect-metadata';
import { type INestApplication, type ModuleMetadata } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import { GlobalExceptionFilter } from '@lib/core/filters/global-exception.filter';
import { ResponseInterceptor } from '@lib/core/interceptors/response.interceptor';
import { APRIL_INTERNAL_KEY_HEADER } from '@lib/core/internal-key';
import { AppCacheController } from '../controllers/app-cache.controller';
import { AppCacheService } from '../services/app-cache.service';

/**
 * Общая сборка для HTTP-спеков /app-cache/*: настоящие фильтр, интерцептор
 * и ValidationPipe приложения, сервис кэша — мок (видно, дошёл ли запрос).
 */
export const DOMAIN = 'april-garant.bitrix24.ru';
export const OTHER_DOMAIN = 'gsr.bitrix24.ru';
export const USER = '447';
export const INTERNAL_KEY = 'test-internal-key';

/** Своя настройка пользователя 447 — как её адресует фрейм конструктора. */
export const OWN = {
    app: 'konstructor',
    domain: DOMAIN,
    key: 'document-provider',
    bxUserId: 447,
};

/** Переменные окружения, которые спеки меняют и возвращают. */
export const ENV_KEYS = [
    'NODE_ENV',
    'AUTH_ENABLED',
    'AUTH_JWT_SECRET',
    'APP_SECRET_KEY',
    'PORTAL_SESSION_GUARD_MODE',
    'APRIL_INTERNAL_GUARD_MODE',
    'APRIL_INTERNAL_API_KEY',
] as const;

export type EnvSnapshot = Partial<Record<(typeof ENV_KEYS)[number], string>>;

export const saveEnv = (): EnvSnapshot =>
    Object.fromEntries(ENV_KEYS.map(key => [key, process.env[key]]));

export const restoreEnv = (snapshot: EnvSnapshot): void => {
    for (const key of ENV_KEYS) {
        const value = snapshot[key];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
};

export const createServiceMock = () => ({
    list: jest.fn(),
    getEntry: jest.fn(),
    set: jest.fn(),
    delete: jest.fn(),
    deleteById: jest.fn(),
    reset: jest.fn(),
    purgeExpired: jest.fn(),
});

export type AppCacheServiceMock = ReturnType<typeof createServiceMock>;

export const resetServiceMock = (service: AppCacheServiceMock): void => {
    service.list.mockReset().mockResolvedValue({ items: [], total: 0 });
    service.getEntry.mockReset().mockResolvedValue({ id: 'e1', data: {} });
    service.set.mockReset().mockResolvedValue({
        id: 'e1',
        checksum: 'c',
        expiredAt: null,
    });
    service.delete.mockReset().mockResolvedValue(true);
    service.deleteById.mockReset().mockResolvedValue(true);
    service.reset
        .mockReset()
        .mockResolvedValue({ deletedDb: 0, deletedRedis: 0 });
    service.purgeExpired.mockReset().mockResolvedValue(0);
};

export const expectNothingCalled = (service: AppCacheServiceMock): void => {
    for (const fn of Object.values(service)) {
        expect(fn).not.toHaveBeenCalled();
    }
};

export interface AppCacheTestApp {
    app: INestApplication;
    moduleRef: TestingModule;
}

/** Контроллер app-cache с моком сервиса; остальное — из `metadata`. */
export async function createAppCacheApp(
    service: AppCacheServiceMock,
    metadata: Pick<ModuleMetadata, 'imports' | 'providers'> = {},
): Promise<AppCacheTestApp> {
    const moduleRef = await Test.createTestingModule({
        imports: metadata.imports ?? [],
        controllers: [AppCacheController],
        providers: [
            { provide: AppCacheService, useValue: service },
            ...(metadata.providers ?? []),
        ],
    }).compile();
    const app = moduleRef.createNestApplication();
    app.useGlobalInterceptors(new ResponseInterceptor());
    app.useGlobalFilters(new GlobalExceptionFilter());
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    return { app, moduleRef };
}

export interface AppCacheAuth {
    /** Заголовок Authorization целиком (например `bearer <токен>`). */
    authorization?: string;
    bearer?: string;
    key?: string;
}

export const postTo =
    (app: INestApplication) =>
    (route: string, body: Record<string, unknown>, auth: AppCacheAuth = {}) => {
        const req = request(app.getHttpServer() as App).post(
            `/app-cache/${route}`,
        );
        const authorization =
            auth.authorization ??
            (auth.bearer ? `Bearer ${auth.bearer}` : undefined);
        if (authorization) req.set('Authorization', authorization);
        if (auth.key !== undefined)
            req.set(APRIL_INTERNAL_KEY_HEADER, auth.key);
        return req.send(body);
    };
