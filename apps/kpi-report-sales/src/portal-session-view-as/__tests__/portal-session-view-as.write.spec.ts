import 'reflect-metadata';
import type { Server } from 'node:http';
import { Module, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { PORTAL_SESSION_VIEW_AS_WRITE_FORBIDDEN_MESSAGE } from '@lib/auth';
import { AiModule } from '@lib/call-lib';
import { AI_ROP_MARK_ROUTES } from '../../ai-analytics/ai-analytics-rop-mark.controller';
import { AI_ANALYTICS_ROUTE_PREFIX } from '../../ai-analytics/constants/ai-analytics.const';
import { AiAnalyticsCorePbxModule } from '../../ai-analytics/core/ai-analytics-core-pbx.module';
import { RopMarkUseCase } from '../../ai-analytics/domain/use-cases/rop-mark.use-case';
import { AiAnalyticsRopMarkModule } from '../../ai-analytics/rop-mark/ai-analytics-rop-mark.module';
import { RopMarkStep } from '../../ai-analytics/steps/rop-mark.step';
import { AiAnalyticsRopMarkStore } from '../../ai-analytics/store/ai-analytics-rop-mark.store';
import { PortalSessionViewAsModule } from '../portal-session-view-as.module';
import {
    access,
    DOMAIN,
    SUPER_USER_ID,
    superUsers,
    VIEWED_ID,
    withViewAsStubs,
} from './fixtures/view-as-app.fixture';

/**
 * «Смотреть как…» — только чтение. Настоящий срез слепой проверки
 * (AiAnalyticsRopMarkModule): пишущие ручки (save, pick) помечены
 * `viewAs: false` и отклоняют чужой requesterUserId даже у
 * суперпользователя вендора, а читающая list в том же модуле его
 * пропускает. Без пометки вендор писал бы метку РОПа от имени
 * просматриваемого: права считаются по requesterUserId, и запрет
 * `assertNotSuperUser` в use-case не срабатывает.
 */

const WEEK = { weekKey: '2026-W49', calls: [], generatedAt: '' };

const ropMark = {
    pick: jest.fn(() => Promise.resolve(WEEK)),
    list: jest.fn(() => Promise.resolve(WEEK)),
    save: jest.fn(() =>
        Promise.resolve({ id: 'm1', replaced: false, blind: true }),
    ),
};

@Module({})
class AiModuleStub {}

@Module({})
class AiCorePbxStub {}

describe('kpi-report-sales: пишущие ручки закрыты для «Смотреть как…»', () => {
    let app: INestApplication;

    beforeAll(async () => {
        const moduleRef = await withViewAsStubs(
            Test.createTestingModule({
                imports: [PortalSessionViewAsModule, AiAnalyticsRopMarkModule],
            }),
        )
            .overrideModule(AiModule)
            .useModule(AiModuleStub)
            .overrideModule(AiAnalyticsCorePbxModule)
            .useModule(AiCorePbxStub)
            .overrideProvider(RopMarkUseCase)
            .useValue(ropMark)
            .overrideProvider(AiAnalyticsRopMarkStore)
            .useValue({})
            .overrideProvider(RopMarkStep)
            .useValue({})
            .compile();
        app = moduleRef.createNestApplication({ logger: false });
        await app.init();
    });

    afterAll(async () => {
        await app.close();
    });

    beforeEach(() => jest.clearAllMocks());

    const post = (route: string, body: Record<string, unknown>) =>
        request(app.getHttpServer() as Server)
            .post(`/${AI_ANALYTICS_ROUTE_PREFIX}/${route}`)
            .set('Authorization', 'Bearer super-user')
            .send({ domain: DOMAIN, ...body });

    const SAVE_BODY = { transcriptionId: 't-1', agree: true };

    it('save: суперпользователь с чужим requesterUserId — 403 с понятным текстом, порт не спрашивается', async () => {
        const response = await post(AI_ROP_MARK_ROUTES.save, {
            ...SAVE_BODY,
            requesterUserId: VIEWED_ID,
        }).expect(403);

        expect((response.body as { message?: string }).message).toBe(
            PORTAL_SESSION_VIEW_AS_WRITE_FORBIDDEN_MESSAGE,
        );
        expect(superUsers.isSuperUser).not.toHaveBeenCalled();
        expect(access.resolveViewer).not.toHaveBeenCalled();
        expect(ropMark.save).not.toHaveBeenCalled();
    });

    it('pick: суперпользователь с чужим requesterUserId — 403, подбор не создаётся', async () => {
        await post(AI_ROP_MARK_ROUTES.pick, {
            requesterUserId: VIEWED_ID,
        }).expect(403);

        expect(ropMark.pick).not.toHaveBeenCalled();
    });

    it('save: суперпользователь от своего имени — проходит до use-case', async () => {
        await post(AI_ROP_MARK_ROUTES.save, {
            ...SAVE_BODY,
            requesterUserId: String(SUPER_USER_ID),
        }).expect(200);

        expect(access.resolveViewer).toHaveBeenCalledWith(
            DOMAIN,
            String(SUPER_USER_ID),
        );
        expect(ropMark.save).toHaveBeenCalledTimes(1);
    });

    it('list того же модуля (чтение): «Смотреть как…» открыт', async () => {
        await post(AI_ROP_MARK_ROUTES.list, {
            requesterUserId: VIEWED_ID,
        }).expect(200);

        expect(superUsers.isSuperUser).toHaveBeenCalledWith(
            DOMAIN,
            SUPER_USER_ID,
        );
        expect(access.resolveViewer).toHaveBeenCalledWith(DOMAIN, VIEWED_ID);
        expect(ropMark.list).toHaveBeenCalledTimes(1);
    });
});
