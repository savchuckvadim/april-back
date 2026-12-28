import {
    type INestApplication,
    type Provider,
    RequestMethod,
    type Type,
} from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import {
    AUTH_OPTIONS,
    type AuthJwtPayload,
    AuthTokenService,
    JwtAuthGuard,
    PORTAL_SESSION_VENDOR_KEY,
    PortalSessionGuard,
    type PortalSessionGuardMode,
    Role,
    RolesGuard,
} from '@lib/auth';

/**
 * Общее для тестов доступа к записи: чем закрыта каждая ручка контроллера
 * и приложение с настоящими проверками входа поверх подменённых токенов.
 */

/** Чем закрыта ручка: вход админки, сессия портала или админка, ничем. */
export type RouteAccess = 'admin' | 'editors' | 'open';

export interface GuardedRoute {
    name: string;
    method: RequestMethod;
    access: RouteAccess;
}

const metadata = <T>(key: string, target: object): T | undefined =>
    Reflect.getMetadata(key, target) as T | undefined;

const accessOf = (guards: unknown[], vendorOpen: boolean): RouteAccess => {
    if (guards.includes(JwtAuthGuard) && guards.includes(RolesGuard)) {
        return 'admin';
    }
    return guards.includes(PortalSessionGuard) && vendorOpen
        ? 'editors'
        : 'open';
};

export const routesOf = (controller: Type): GuardedRoute[] => {
    const prototype = controller.prototype as Record<string, unknown>;
    const classGuards = metadata<unknown[]>(GUARDS_METADATA, controller) ?? [];
    return Object.getOwnPropertyNames(prototype).flatMap(key => {
        const handler = prototype[key];
        if (typeof handler !== 'function') return [];
        const method = metadata<RequestMethod>(METHOD_METADATA, handler);
        if (method === undefined) return [];
        const guards = [
            ...classGuards,
            ...(metadata<unknown[]>(GUARDS_METADATA, handler) ?? []),
        ];
        const vendorOpen =
            metadata<boolean>(PORTAL_SESSION_VENDOR_KEY, handler) === true;
        return [
            {
                name: `${controller.name}.${key}`,
                method,
                access: accessOf(guards, vendorOpen),
            },
        ];
    });
};

const TOKENS: Record<string, AuthJwtPayload> = {
    admin: { sub: 'admin', login: 'admin', role: Role.SUPER_USER },
    employee: {
        sub: 'portal:test:1',
        login: '1@test',
        role: Role.CLIENT,
        domain: 'test.bitrix24.ru',
        bitrixUserId: '1',
    },
};

/** Приложение из контроллеров: токены подменены, проверки входа настоящие. */
export const makeGuardedApp = async (
    guardMode: PortalSessionGuardMode,
    controllers: Type[],
    providers: Provider[],
): Promise<INestApplication> => {
    const moduleRef = await Test.createTestingModule({
        controllers,
        providers: [
            ...providers,
            {
                provide: AuthTokenService,
                useValue: {
                    verify: (token: string) => {
                        const user = TOKENS[token];
                        if (!user) throw new Error('invalid');
                        return user;
                    },
                },
            },
            {
                provide: AUTH_OPTIONS,
                useValue: {
                    enabled: true,
                    publicPaths: [],
                    portalSession: { guardMode },
                },
            },
        ],
    }).compile();
    const app = moduleRef.createNestApplication({ logger: false });
    await app.init();
    return app;
};

/** Коды ответа на запрос: без токена, от сотрудника портала, от админки. */
export const statusesOf = async (
    app: INestApplication,
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
): Promise<number[]> => {
    const codes: number[] = [];
    for (const token of [null, 'employee', 'admin']) {
        const call = request(app.getHttpServer() as App)[method](path);
        if (token) void call.set('Authorization', `Bearer ${token}`);
        if (method !== 'get') void call.send({});
        codes.push((await call).status);
    }
    return codes;
};
