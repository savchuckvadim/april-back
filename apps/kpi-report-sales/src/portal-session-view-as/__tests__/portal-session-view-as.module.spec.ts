import 'reflect-metadata';
import type { Server } from 'node:http';
import { Logger, Module, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import {
    type AuthJwtPayload,
    type AuthModuleOptions,
    AuthTokenService,
    Role,
} from '@lib/auth';
import { AUTH_OPTIONS } from '@lib/auth/config/auth.constants';
import { BxDepartmentModule, BxSuperUserService } from '@lib/bx-department';
import { AI_ABOUT_ROUTE } from '../../ai-analytics/about/ai-analytics-about.const';
import { AiAnalyticsAboutModule } from '../../ai-analytics/about/ai-analytics-about.module';
import { AiAnalyticsAboutUseCase } from '../../ai-analytics/about/ai-analytics-about.use-case';
import { AI_ANALYTICS_ROUTE_PREFIX } from '../../ai-analytics/constants/ai-analytics.const';
import { AiAnalyticsCoreModule } from '../../ai-analytics/core/ai-analytics-core.module';
import { RequesterAccessService } from '../../ai-analytics/domain/access/requester-access.service';
import { PortalSessionViewAsModule } from '../portal-session-view-as.module';

/**
 * Собранный модуль: настоящий срез «Как считаем» (AiAnalyticsAboutModule —
 * свой @Module с PortalSessionModule и контроллером под guard'ом) рядом с
 * PortalSessionViewAsModule, как в корне приложения. Guard ручки Nest
 * создаёт в модуле контроллера, порт приходит только через @Global —
 * если глобальность пропадёт, суперпользователь получит 403.
 *
 * Подменены только внешние зависимости: ядро витрины (права), сценарий
 * ручки, проверка ключа и список суперпользователей (BxDepartmentModule).
 */

const DOMAIN = 'april.bitrix24.ru';
const SUPER_USER_ID = 1;
const LEADER_ID = 99;
const VIEWED_ID = '447';

const sessionOf = (bitrixUserId: number): AuthJwtPayload => ({
    sub: `portal:${DOMAIN}:${bitrixUserId}`,
    login: `${bitrixUserId}@${DOMAIN}`,
    role: Role.CLIENT,
    domain: DOMAIN,
    bitrixUserId: String(bitrixUserId),
    isAdmin: false,
});

const SESSIONS: Record<string, AuthJwtPayload> = {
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

const superUsers = {
    isSuperUser: jest.fn((domain: string, userId: number) =>
        Promise.resolve(domain === DOMAIN && userId === SUPER_USER_ID),
    ),
};

const access = {
    resolveViewer: jest.fn(() => Promise.resolve({ role: 'cup' })),
};

const about = { execute: jest.fn(() => Promise.resolve({ status: 'ready' })) };

/** Вместо BxDepartmentModule: только список суперпользователей. */
@Module({
    providers: [{ provide: BxSuperUserService, useValue: superUsers }],
    exports: [BxSuperUserService],
})
class SuperUsersStubModule {}

/** Вместо ядра витрины: только права (RequesterAccessService). */
@Module({
    providers: [{ provide: RequesterAccessService, useValue: access }],
    exports: [RequesterAccessService],
})
class AiCoreStubModule {}

describe('kpi-report-sales: guard сессии в собранном модуле видит порт «Смотреть как…»', () => {
    let app: INestApplication;
    let log: jest.SpyInstance;

    beforeAll(async () => {
        const moduleRef = await Test.createTestingModule({
            imports: [PortalSessionViewAsModule, AiAnalyticsAboutModule],
        })
            .overrideModule(BxDepartmentModule)
            .useModule(SuperUsersStubModule)
            .overrideModule(AiAnalyticsCoreModule)
            .useModule(AiCoreStubModule)
            .overrideProvider(AiAnalyticsAboutUseCase)
            .useValue(about)
            .overrideProvider(AuthTokenService)
            .useValue({
                verify: (token: string): AuthJwtPayload => {
                    const session = SESSIONS[token];
                    if (!session) throw new Error('invalid');
                    return session;
                },
            })
            .overrideProvider(AUTH_OPTIONS)
            .useValue(OPTIONS)
            .compile();
        app = moduleRef.createNestApplication({ logger: false });
        await app.init();
    });

    afterAll(async () => {
        await app.close();
    });

    beforeEach(() => {
        jest.clearAllMocks();
        log = jest
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined);
    });

    afterEach(() => log.mockRestore());

    const post = (token: string, body: Record<string, unknown>) =>
        request(app.getHttpServer() as Server)
            .post(`/${AI_ANALYTICS_ROUTE_PREFIX}/${AI_ABOUT_ROUTE}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ endpoint: 'overview', ...body });

    it('суперпользователь с чужим requesterUserId проходит, права считаются за просматриваемого', async () => {
        await post('super-user', {
            domain: DOMAIN,
            requesterUserId: VIEWED_ID,
        }).expect(200);

        expect(superUsers.isSuperUser).toHaveBeenCalledWith(
            DOMAIN,
            SUPER_USER_ID,
        );
        expect(access.resolveViewer).toHaveBeenCalledWith(DOMAIN, VIEWED_ID);
        expect(log).toHaveBeenCalledWith(
            expect.stringContaining(
                `суперпользователь ${SUPER_USER_ID} смотрит как ${VIEWED_ID}`,
            ),
        );
    });

    it('обычный руководитель с чужим requesterUserId — 403, ручка не вызывается', async () => {
        await post('leader', {
            domain: DOMAIN,
            requesterUserId: VIEWED_ID,
        }).expect(403);

        expect(superUsers.isSuperUser).toHaveBeenCalledWith(DOMAIN, LEADER_ID);
        expect(access.resolveViewer).not.toHaveBeenCalled();
        expect(about.execute).not.toHaveBeenCalled();
    });

    it('руководитель от себя — проходит, порт не спрашивается', async () => {
        await post('leader', {
            domain: DOMAIN,
            requesterUserId: String(LEADER_ID),
        }).expect(200);

        expect(superUsers.isSuperUser).not.toHaveBeenCalled();
    });

    it('суперпользователь с чужим доменом — 403, порт не спрашивается', async () => {
        await post('super-user', {
            domain: 'other.bitrix24.ru',
            requesterUserId: VIEWED_ID,
        }).expect(403);

        expect(superUsers.isSuperUser).not.toHaveBeenCalled();
        expect(access.resolveViewer).not.toHaveBeenCalled();
    });
});
