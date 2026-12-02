import 'reflect-metadata';
import type { Server } from 'node:http';
import { Logger, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AI_ABOUT_ROUTE } from '../../ai-analytics/about/ai-analytics-about.const';
import { AiAnalyticsAboutModule } from '../../ai-analytics/about/ai-analytics-about.module';
import { AiAnalyticsAboutUseCase } from '../../ai-analytics/about/ai-analytics-about.use-case';
import { AI_ANALYTICS_ROUTE_PREFIX } from '../../ai-analytics/constants/ai-analytics.const';
import { PortalSessionViewAsModule } from '../portal-session-view-as.module';
import {
    access,
    DOMAIN,
    LEADER_ID,
    SUPER_USER_ID,
    superUsers,
    VIEWED_ID,
    withViewAsStubs,
} from './fixtures/view-as-app.fixture';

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

const about = { execute: jest.fn(() => Promise.resolve({ status: 'ready' })) };

describe('kpi-report-sales: guard сессии в собранном модуле видит порт «Смотреть как…»', () => {
    let app: INestApplication;
    let log: jest.SpyInstance;

    beforeAll(async () => {
        const moduleRef = await withViewAsStubs(
            Test.createTestingModule({
                imports: [PortalSessionViewAsModule, AiAnalyticsAboutModule],
            }),
        )
            .overrideProvider(AiAnalyticsAboutUseCase)
            .useValue(about)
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
