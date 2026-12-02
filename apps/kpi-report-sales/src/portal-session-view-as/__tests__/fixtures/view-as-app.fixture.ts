import { Module } from '@nestjs/common';
import type { TestingModuleBuilder } from '@nestjs/testing';
import {
    type AuthJwtPayload,
    type AuthModuleOptions,
    AuthTokenService,
    Role,
} from '@lib/auth';
import { AUTH_OPTIONS } from '@lib/auth/config/auth.constants';
import { BxDepartmentModule, BxSuperUserService } from '@lib/bx-department';
import { AiAnalyticsCoreModule } from '../../../ai-analytics/core/ai-analytics-core.module';
import { RequesterAccessService } from '../../../ai-analytics/domain/access/requester-access.service';

/**
 * Общие заготовки срезовых спек «Смотреть как…»: настоящий модуль среза
 * рядом с PortalSessionViewAsModule, подменены только внешние зависимости
 * (проверка ключа, список суперпользователей, права из ядра витрины).
 */

export const DOMAIN = 'april.bitrix24.ru';
export const SUPER_USER_ID = 1;
export const LEADER_ID = 99;
export const VIEWED_ID = '447';

export const sessionOf = (bitrixUserId: number): AuthJwtPayload => ({
    sub: `portal:${DOMAIN}:${bitrixUserId}`,
    login: `${bitrixUserId}@${DOMAIN}`,
    role: Role.CLIENT,
    domain: DOMAIN,
    bitrixUserId: String(bitrixUserId),
    isAdmin: false,
});

/** Ключи сессий по Bearer-строке: суперпользователь и обычный руководитель. */
export const SESSIONS: Record<string, AuthJwtPayload> = {
    'super-user': sessionOf(SUPER_USER_ID),
    leader: sessionOf(LEADER_ID),
};

const OPTIONS: AuthModuleOptions = {
    enabled: true,
    jwt: { secret: 's', expiresIn: '1h' },
    superUser: { login: 'su', passwordHash: 'x' },
    publicPaths: [],
    portalSession: { guardMode: 'enforce' },
};

export const superUsers = {
    isSuperUser: jest.fn((domain: string, userId: number) =>
        Promise.resolve(domain === DOMAIN && userId === SUPER_USER_ID),
    ),
};

export const access = {
    resolve: jest.fn(() => Promise.resolve({ role: 'cup' })),
    resolveViewer: jest.fn(() => Promise.resolve({ role: 'cup' })),
};

/** Вместо BxDepartmentModule: только список суперпользователей. */
@Module({
    providers: [{ provide: BxSuperUserService, useValue: superUsers }],
    exports: [BxSuperUserService],
})
export class SuperUsersStubModule {}

/** Вместо ядра витрины: только права (RequesterAccessService). */
@Module({
    providers: [{ provide: RequesterAccessService, useValue: access }],
    exports: [RequesterAccessService],
})
export class AiCoreStubModule {}

/** Общие подмены: суперпользователи, ядро витрины, ключ сессии, enforce. */
export const withViewAsStubs = (
    builder: TestingModuleBuilder,
): TestingModuleBuilder =>
    builder
        .overrideModule(BxDepartmentModule)
        .useModule(SuperUsersStubModule)
        .overrideModule(AiAnalyticsCoreModule)
        .useModule(AiCoreStubModule)
        .overrideProvider(AuthTokenService)
        .useValue({
            verify: (token: string): AuthJwtPayload => {
                const session = SESSIONS[token];
                if (!session) throw new Error('invalid');
                return session;
            },
        })
        .overrideProvider(AUTH_OPTIONS)
        .useValue(OPTIONS);
