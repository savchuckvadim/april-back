import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { AppCacheService } from '@lib/app-cache';
import { PrismaService } from '@/core/prisma/prisma.service';
import { WsService } from '@/core/ws';
import {
    metadataList,
    missingDependencies,
    type Ctor,
} from '../../../ai-analytics/__tests__/fixtures/module-di.util';
import { AiAnalyticsCorePbxModule } from '../../../ai-analytics/core/ai-analytics-core-pbx.module';
import { ReportModule } from '../../../report/report.module';
import { PlansModule } from '../../plans.module';
import { PlanDaysModule } from '../plan-days.module';

/**
 * Статическая проверка DI планов по дням (без поднятия Nest): каждая
 * зависимость провайдеров и контроллеров закрыта своими провайдерами,
 * экспортами импортов или глобальными модулями корня приложения.
 * Сервисный модуль — без контроллеров (его импортируют отчёт и
 * AI-аналитика), ручки — только в PlansModule.
 */
const GLOBALS: Ctor[] = [
    PrismaService,
    WsService,
    AppCacheService,
    ConfigService,
];

describe('DI планов по дням', () => {
    it.each([
        ['PlanDaysModule (сервисы планов по дням)', PlanDaysModule],
        ['PlansModule (ручки планов и крон зеркала)', PlansModule],
        ['ReportModule (план в ответе отчёта)', ReportModule],
        [
            'AiAnalyticsCorePbxModule (планы AI-аналитики)',
            AiAnalyticsCorePbxModule,
        ],
    ])('%s: все зависимости закрыты', (_name, module) => {
        expect(missingDependencies(module as Ctor, GLOBALS)).toEqual([]);
    });

    it('контроллеры — только у PlansModule', () => {
        expect(metadataList(PlanDaysModule, 'controllers')).toEqual([]);
        expect(
            metadataList(PlansModule, 'controllers').map(
                controller => controller.name,
            ),
        ).toEqual([
            'PlansController',
            'PlanNormsController',
            'PlanNormsCommonController',
            'PlanDaysController',
            'PlanMirrorController',
        ]);
    });
});
