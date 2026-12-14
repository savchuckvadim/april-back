import 'reflect-metadata';
import { AppCacheService } from '@lib/app-cache';
import { PrismaService } from '@/core/prisma/prisma.service';
import { WsService } from '@/core/ws';
import { KpiDayStoreAdminModule, KpiDayStoreModule } from '@lib/kpi-day-store';
import {
    metadataList,
    missingDependencies,
    type Ctor,
} from '../../ai-analytics/__tests__/fixtures/module-di.util';
import { ReportModule } from '../../report/report.module';
import { DayStoreCheckDispatchModule } from '../day-store-check-dispatch.module';
import { DayStoreModule } from '../day-store.module';

/**
 * Статическая проверка DI-графа хранилища показателей по дням (без
 * поднятия Nest): каждая зависимость конструктора провайдера и
 * контроллера закрыта своими провайдерами, экспортами импортов или
 * глобальными (PrismaModule, WsModule, AppCacheModule — @Global в корне
 * приложения).
 * Ручки хранилища — только в админ-модуле, сервисные модули без них.
 */
const GLOBALS: Ctor[] = [PrismaService, WsService, AppCacheService];

describe('DI хранилища показателей по дням', () => {
    it.each([
        ['KpiDayStoreModule', KpiDayStoreModule],
        ['KpiDayStoreAdminModule', KpiDayStoreAdminModule],
        ['DayStoreModule', DayStoreModule],
        ['DayStoreCheckDispatchModule', DayStoreCheckDispatchModule],
        ['ReportModule (воркер отчёта со сверкой)', ReportModule],
    ])('%s: все зависимости закрыты', (_name, module) => {
        expect(missingDependencies(module as Ctor, GLOBALS)).toEqual([]);
    });

    it('контроллеры — только у админ-модуля', () => {
        expect(metadataList(KpiDayStoreModule, 'controllers')).toEqual([]);
        expect(metadataList(DayStoreModule, 'controllers')).toEqual([]);
        expect(
            metadataList(DayStoreCheckDispatchModule, 'controllers'),
        ).toEqual([]);
        expect(
            metadataList(KpiDayStoreAdminModule, 'controllers').map(
                controller => controller.name,
            ),
        ).toEqual(['KpiDayStoreAdminController']);
    });
});
