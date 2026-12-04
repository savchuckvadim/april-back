import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import {
    GUARDS_METADATA,
    METHOD_METADATA,
    PATH_METADATA,
} from '@nestjs/common/constants';
import { JwtAuthGuard, Role, RolesGuard } from '@lib/auth';
import { ROLES_KEY } from '@lib/auth/config/auth.constants';
import {
    AI_ANALYTICS_ADMIN_PATH,
    AI_ANALYTICS_ADMIN_TAG,
} from '../controllers/admin-controller.const';
import { AiAnalyticsAuditAdminController } from '../controllers/audit.admin.controller';
import { AiAnalyticsFeedbackCostAdminController } from '../controllers/feedback-cost.admin.controller';
import { AiAnalyticsGoldenSetAdminController } from '../controllers/golden-set.admin.controller';
import {
    AI_ANALYTICS_PHASE4_ADMIN_ROUTES,
    AiAnalyticsPhase4AdminController,
} from '../controllers/phase4.admin.controller';
import { AiAnalyticsForecastBreakdownAdminController } from '../controllers/forecast-breakdown.admin.controller';
import {
    AI_ANALYTICS_FACTS_CATCHUP_ROUTES,
    AiAnalyticsFactsCatchupAdminController,
} from '../controllers/facts-catchup.admin.controller';
import { AiAnalyticsPipelineAdminController } from '../controllers/pipeline.admin.controller';
import {
    AI_ANALYTICS_REANALYZE_ROUTES,
    AiAnalyticsReanalyzeAdminController,
} from '../controllers/reanalyze.admin.controller';
import { AiAnalyticsRetentionAdminController } from '../controllers/retention.admin.controller';
import { AiAnalyticsSmartBackfillAdminController } from '../controllers/smart-backfill.admin.controller';
import {
    AI_GUIDE_ROUTES,
    AiAnalyticsGuideAdminController,
} from '../guide/ai-guide.admin.controller';
import { AiAnalyticsLaunchAdminController } from '../launch/ai-analytics-launch.admin.controller';
import { AiAnalyticsOwnerReportExportAdminController } from '../controllers/owner-report-export.admin.controller';
import { AiAnalyticsRefreshAdminController } from '../controllers/refresh.admin.controller';
import { AiAnalyticsDealMovementAdminController } from '../controllers/deal-movement.admin.controller';
import { AiAnalyticsPeriodDigestAdminController } from '../controllers/period-digest.admin.controller';
import { SalesAiAnalyticsRefreshModule } from '../refresh/sales-ai-analytics-refresh.module';
import { AiAnalyticsCallReviewsAdminController } from '../call-reviews/call-reviews.admin.controller';
import { SalesAiAnalyticsCallReviewsModule } from '../call-reviews/sales-ai-analytics-call-reviews.module';
import { SalesAiAnalyticsLaunchModule } from '../launch/sales-ai-analytics-launch.module';
import { SalesAiAnalyticsAdminModule } from '../sales-ai-analytics-admin.module';
import { SalesAiAnalyticsAuditModule } from '../sales-ai-analytics-audit.module';
import { SalesAiAnalyticsOpsModule } from '../sales-ai-analytics-ops.module';
import { SalesAiAnalyticsProbeModule } from '../sales-ai-analytics-probe.module';
import { SalesAiAnalyticsRetentionCronModule } from '../sales-ai-analytics-retention-cron.module';
import { AI_ANALYTICS_ETL_STATUS_DEFAULTS } from '../dto/ai-analytics-etl-status-query.dto';
import { AI_ANALYTICS_BACKTEST_HISTORY } from '../dto/ai-analytics-phase4-query.dto';
import { AI_ANALYTICS_RETENTION_DEFAULTS } from '../services/ai-analytics-retention.service';
import { GOLDEN_SET_MESSAGES } from '../services/ai-analytics-golden-set.service';

const ADMIN_CONTROLLERS = [
    AiAnalyticsAuditAdminController,
    AiAnalyticsPipelineAdminController,
    AiAnalyticsRetentionAdminController,
    AiAnalyticsFeedbackCostAdminController,
    AiAnalyticsGoldenSetAdminController,
    AiAnalyticsPhase4AdminController,
    AiAnalyticsForecastBreakdownAdminController,
    AiAnalyticsReanalyzeAdminController,
    AiAnalyticsFactsCatchupAdminController,
    AiAnalyticsSmartBackfillAdminController,
    AiAnalyticsGuideAdminController,
    AiAnalyticsLaunchAdminController,
    AiAnalyticsOwnerReportExportAdminController,
    AiAnalyticsRefreshAdminController,
    AiAnalyticsDealMovementAdminController,
    AiAnalyticsPeriodDigestAdminController,
    AiAnalyticsCallReviewsAdminController,
];

const metadataOf = (key: string, target: unknown): unknown[] =>
    (Reflect.getMetadata(key, target as object) as unknown[] | undefined) ?? [];

/** Метаданные роута висят на самой функции метода (не на дескрипторе). */
function handlerOf(controller: object, method: string): object {
    return Object.getOwnPropertyDescriptor(
        (controller as { prototype: object }).prototype,
        method,
    )?.value as object;
}

describe('админ-контроллеры AI-аналитики', () => {
    it('все под одним путём admin/ai-analytics и одним тегом Swagger', () => {
        for (const controller of ADMIN_CONTROLLERS) {
            expect(Reflect.getMetadata(PATH_METADATA, controller)).toBe(
                AI_ANALYTICS_ADMIN_PATH,
            );
            expect(
                Reflect.getMetadata('swagger/apiUseTags', controller),
            ).toEqual([AI_ANALYTICS_ADMIN_TAG]);
        }
    });

    it('у всех гарды JwtAuthGuard + RolesGuard и роль SUPER_USER', () => {
        for (const controller of ADMIN_CONTROLLERS) {
            expect(Reflect.getMetadata(GUARDS_METADATA, controller)).toEqual([
                JwtAuthGuard,
                RolesGuard,
            ]);
            expect(Reflect.getMetadata(ROLES_KEY, controller)).toEqual([
                Role.SUPER_USER,
            ]);
        }
    });

    it('роуты и методы: recompute, backfill, etl-status', () => {
        const routes: [string, string, number][] = [
            ['recompute', 'recompute', RequestMethod.POST],
            ['backfill', 'backfill', RequestMethod.POST],
            ['status', 'etl-status', RequestMethod.GET],
        ];
        for (const [method, path, verb] of routes) {
            const handler = handlerOf(
                AiAnalyticsPipelineAdminController,
                method,
            );
            expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(path);
            expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(verb);
        }
    });

    it('роуты и методы: retention/run, feedback, cost, golden-set, golden-set/run', () => {
        const retention = handlerOf(AiAnalyticsRetentionAdminController, 'run');
        expect(Reflect.getMetadata(PATH_METADATA, retention)).toBe(
            'retention/run',
        );
        expect(Reflect.getMetadata(METHOD_METADATA, retention)).toBe(
            RequestMethod.POST,
        );

        const feedback = handlerOf(
            AiAnalyticsFeedbackCostAdminController,
            'feedbackSummary',
        );
        expect(Reflect.getMetadata(PATH_METADATA, feedback)).toBe('feedback');
        expect(Reflect.getMetadata(METHOD_METADATA, feedback)).toBe(
            RequestMethod.GET,
        );

        const cost = handlerOf(
            AiAnalyticsFeedbackCostAdminController,
            'costSummary',
        );
        expect(Reflect.getMetadata(PATH_METADATA, cost)).toBe('cost');

        const list = handlerOf(AiAnalyticsGoldenSetAdminController, 'list');
        expect(Reflect.getMetadata(PATH_METADATA, list)).toBe('golden-set');
        expect(Reflect.getMetadata(METHOD_METADATA, list)).toBe(
            RequestMethod.GET,
        );

        const run = handlerOf(AiAnalyticsGoldenSetAdminController, 'run');
        expect(Reflect.getMetadata(PATH_METADATA, run)).toBe('golden-set/run');
        expect(Reflect.getMetadata(METHOD_METADATA, run)).toBe(
            RequestMethod.POST,
        );
    });
});

describe('роуты догона признаков (этап B4): facts-catchup, facts-catchup-status', () => {
    it('POST facts-catchup ставит джобу, GET facts-catchup-status читает статус', () => {
        const run = handlerOf(AiAnalyticsFactsCatchupAdminController, 'run');
        expect(Reflect.getMetadata(PATH_METADATA, run)).toBe(
            AI_ANALYTICS_FACTS_CATCHUP_ROUTES.run,
        );
        expect(Reflect.getMetadata(METHOD_METADATA, run)).toBe(
            RequestMethod.POST,
        );
        const status = handlerOf(
            AiAnalyticsFactsCatchupAdminController,
            'status',
        );
        expect(Reflect.getMetadata(PATH_METADATA, status)).toBe(
            AI_ANALYTICS_FACTS_CATCHUP_ROUTES.status,
        );
        expect(Reflect.getMetadata(METHOD_METADATA, status)).toBe(
            RequestMethod.GET,
        );
    });
});

describe('роуты переразбора истории (этап 1B): reanalyze, reanalyze-status', () => {
    it('POST reanalyze ставит джобу, GET reanalyze-status читает статус', () => {
        const run = handlerOf(AiAnalyticsReanalyzeAdminController, 'run');
        expect(Reflect.getMetadata(PATH_METADATA, run)).toBe(
            AI_ANALYTICS_REANALYZE_ROUTES.run,
        );
        expect(Reflect.getMetadata(METHOD_METADATA, run)).toBe(
            RequestMethod.POST,
        );
        const status = handlerOf(AiAnalyticsReanalyzeAdminController, 'status');
        expect(Reflect.getMetadata(PATH_METADATA, status)).toBe(
            AI_ANALYTICS_REANALYZE_ROUTES.status,
        );
        expect(Reflect.getMetadata(METHOD_METADATA, status)).toBe(
            RequestMethod.GET,
        );
    });

    it('контроллер передаёт только заданные поля тела в сервис', async () => {
        const service = {
            run: jest.fn().mockResolvedValue({}),
            status: jest.fn().mockResolvedValue({}),
        };
        const controller = new AiAnalyticsReanalyzeAdminController(
            service as never,
            {} as never,
        );
        await controller.run({
            domain: 'gsr.bitrix24.ru',
            from: '2026-09-01',
            to: '2026-10-19',
            dryRun: true,
        });
        expect(service.run).toHaveBeenCalledWith({
            domain: 'gsr.bitrix24.ru',
            from: '2026-09-01',
            to: '2026-10-19',
            dryRun: true,
        });
        await controller.status({
            domain: 'gsr.bitrix24.ru',
            from: '2026-09-01',
            to: '2026-10-19',
        });
        expect(service.status).toHaveBeenCalledWith(
            'gsr.bitrix24.ru',
            '2026-09-01',
            '2026-10-19',
        );
    });
});

describe('роуты путеводителя: guide, guide/:code', () => {
    it('GET guide — оглавление, GET guide/:code — раздел', () => {
        const list = handlerOf(AiAnalyticsGuideAdminController, 'list');
        expect(Reflect.getMetadata(PATH_METADATA, list)).toBe(
            AI_GUIDE_ROUTES.list,
        );
        expect(Reflect.getMetadata(METHOD_METADATA, list)).toBe(
            RequestMethod.GET,
        );
        const entry = handlerOf(AiAnalyticsGuideAdminController, 'entry');
        expect(Reflect.getMetadata(PATH_METADATA, entry)).toBe(
            AI_GUIDE_ROUTES.entry,
        );
        expect(Reflect.getMetadata(METHOD_METADATA, entry)).toBe(
            RequestMethod.GET,
        );
    });
});

describe('роуты Фазы 4: pool-status, forecast-backtest, recommendation-effect, quality-link', () => {
    it.each([
        ['poolStatus', 'pool-status'],
        ['forecastBacktest', 'forecast-backtest'],
        ['recommendationEffect', 'recommendation-effect'],
        ['qualityLink', 'quality-link'],
    ])('%s → GET %s', (method, path) => {
        const handler = handlerOf(AiAnalyticsPhase4AdminController, method);
        expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(path);
        expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(
            RequestMethod.GET,
        );
    });

    it('маршруты — из справочника, без повторов', () => {
        const paths = Object.values(AI_ANALYTICS_PHASE4_ADMIN_ROUTES);
        expect(new Set(paths).size).toBe(paths.length);
        expect(paths).toHaveLength(4);
    });
});

describe('раскол модулей (ai/rules/app-api-surface.md)', () => {
    it('сервисные модули — без контроллеров, контроллеры только в admin-модуле', () => {
        expect(metadataOf('controllers', SalesAiAnalyticsAuditModule)).toEqual(
            [],
        );
        expect(metadataOf('controllers', SalesAiAnalyticsProbeModule)).toEqual(
            [],
        );
        expect(metadataOf('controllers', SalesAiAnalyticsOpsModule)).toEqual(
            [],
        );
        expect(metadataOf('controllers', SalesAiAnalyticsLaunchModule)).toEqual(
            [],
        );
        expect(
            metadataOf('controllers', SalesAiAnalyticsCallReviewsModule),
        ).toEqual([]);
        expect(
            metadataOf('controllers', SalesAiAnalyticsRetentionCronModule),
        ).toEqual([]);
        expect(metadataOf('controllers', SalesAiAnalyticsAdminModule)).toEqual(
            ADMIN_CONTROLLERS,
        );
    });

    it('admin-модуль импортирует ровно шесть сервисных модулей', () => {
        expect(metadataOf('imports', SalesAiAnalyticsAdminModule)).toEqual([
            SalesAiAnalyticsAuditModule,
            SalesAiAnalyticsProbeModule,
            SalesAiAnalyticsOpsModule,
            SalesAiAnalyticsLaunchModule,
            SalesAiAnalyticsRefreshModule,
            SalesAiAnalyticsCallReviewsModule,
        ]);
    });

    it('крон ретенции не в admin-модуле: в apps/admin нет ScheduleModule', () => {
        expect(
            metadataOf('imports', SalesAiAnalyticsAdminModule),
        ).not.toContain(SalesAiAnalyticsRetentionCronModule);
        expect(metadataOf('providers', SalesAiAnalyticsOpsModule)).toEqual(
            expect.not.arrayContaining([
                expect.objectContaining({
                    name: 'AiAnalyticsRetentionScheduler',
                }),
            ]),
        );
    });
});

describe('делегирование контроллеров в сервисы', () => {
    it('recompute и backfill передают поля тела как есть', async () => {
        const pipeline = {
            recompute: jest.fn().mockResolvedValue({}),
            backfill: jest.fn().mockResolvedValue({}),
        };
        const etlStatus = { status: jest.fn().mockResolvedValue({}) };
        const controller = new AiAnalyticsPipelineAdminController(
            pipeline as never,
            etlStatus as never,
        );
        await controller.recompute({
            domain: 'd',
            rhythm: 'weekly',
            monthKey: '2026-08',
            weekKey: '2026-W35',
            steps: ['calls'],
        });
        expect(pipeline.recompute).toHaveBeenCalledWith({
            domain: 'd',
            rhythm: 'weekly',
            monthKey: '2026-08',
            weekKey: '2026-W35',
            steps: ['calls'],
        });

        await controller.backfill({
            domain: 'd',
            from: '2026-01',
            to: '2026-02',
        });
        expect(pipeline.backfill).toHaveBeenCalledWith({
            domain: 'd',
            from: '2026-01',
            to: '2026-02',
        });
    });

    it('etl-status: days по умолчанию 7, явный — как есть', async () => {
        const etlStatus = { status: jest.fn().mockResolvedValue({}) };
        const controller = new AiAnalyticsPipelineAdminController(
            { recompute: jest.fn(), backfill: jest.fn() } as never,
            etlStatus as never,
        );
        await controller.status({ domain: 'd' });
        expect(etlStatus.status).toHaveBeenCalledWith(
            'd',
            AI_ANALYTICS_ETL_STATUS_DEFAULTS.days,
        );
        await controller.status({ domain: 'd', days: 30 });
        expect(etlStatus.status).toHaveBeenLastCalledWith('d', 30);
    });

    it('retention/run: dryRun по умолчанию true, sampleLimit — 20', async () => {
        const retention = { run: jest.fn().mockResolvedValue({}) };
        const controller = new AiAnalyticsRetentionAdminController(
            retention as never,
        );
        await controller.run({ domain: 'd' });
        expect(retention.run).toHaveBeenCalledWith({
            domain: 'd',
            dryRun: true,
            sampleLimit: AI_ANALYTICS_RETENTION_DEFAULTS.sampleLimit,
        });
        await controller.run({ domain: 'd', dryRun: false, sampleLimit: 5 });
        expect(retention.run).toHaveBeenLastCalledWith({
            domain: 'd',
            dryRun: false,
            sampleLimit: 5,
        });
    });

    it('ручки Фазы 4 делегируют в сервис; months по умолчанию 6, явный — как есть', async () => {
        const phase4 = {
            poolStatus: jest
                .fn()
                .mockResolvedValue({ domain: 'd', latest: null }),
            forecastBacktest: jest.fn().mockResolvedValue({}),
            recommendationEffect: jest.fn().mockResolvedValue({}),
            qualityLink: jest.fn().mockResolvedValue({}),
        };
        const controller = new AiAnalyticsPhase4AdminController(
            phase4 as never,
        );

        await expect(controller.poolStatus({ domain: 'd' })).resolves.toEqual({
            domain: 'd',
            latest: null,
        });
        await controller.recommendationEffect({ domain: 'd' });
        await controller.qualityLink({ domain: 'd' });
        await controller.forecastBacktest({ domain: 'd' });
        await controller.forecastBacktest({ domain: 'd', months: 12 });

        expect(phase4.poolStatus).toHaveBeenCalledWith('d');
        expect(phase4.recommendationEffect).toHaveBeenCalledWith('d');
        expect(phase4.qualityLink).toHaveBeenCalledWith('d');
        expect(phase4.forecastBacktest).toHaveBeenNthCalledWith(
            1,
            'd',
            AI_ANALYTICS_BACKTEST_HISTORY.months,
        );
        expect(phase4.forecastBacktest).toHaveBeenLastCalledWith('d', 12);
    });

    it('golden-set/run передаёт домен и квоту сервису и отдаёт его ответ', async () => {
        const goldenSet = {
            list: jest.fn(),
            run: jest.fn().mockResolvedValue({
                domain: 'd',
                dispatched: false,
                jobId: null,
                reason: GOLDEN_SET_MESSAGES.runNotWired,
                quota: 300,
            }),
        };
        const controller = new AiAnalyticsGoldenSetAdminController(
            goldenSet as never,
        );
        const result = await controller.run({ domain: 'd', quota: 50 });
        expect(goldenSet.run).toHaveBeenCalledWith({ domain: 'd', quota: 50 });
        expect(result.dispatched).toBe(false);
        expect(result.jobId).toBeNull();
        expect(result.reason).toContain('не подключён');
    });
});
