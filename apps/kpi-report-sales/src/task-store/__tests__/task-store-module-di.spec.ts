import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { AppCacheService } from '@lib/app-cache';
import { PrismaService } from '@/core/prisma/prisma.service';
import { WsService } from '@/core/ws';
import {
    metadataList,
    missingDependencies,
    type Ctor,
} from '../../ai-analytics/__tests__/fixtures/module-di.util';
import { KpiTaskStoreLoadModule } from '../task-store-load.module';
import { KpiTaskStoreSalesModule } from '../task-store.module';
import { KpiTaskStoreEntryDeltaService } from '../services/task-store-entry-delta.service';

/**
 * Статическая проверка DI-графа хранилища задач в kpi-report-sales (без
 * поднятия Nest): зависимости закрыты своими провайдерами, экспортами
 * импортов или глобальными; контроллеров нет (ручки — в админке).
 */
const GLOBALS: Ctor[] = [
    PrismaService,
    WsService,
    AppCacheService,
    ConfigService,
];

describe('DI хранилища задач (kpi-report-sales)', () => {
    it.each([
        [
            'KpiTaskStoreLoadModule (проходы и короткая дочитка)',
            KpiTaskStoreLoadModule,
        ],
        [
            'KpiTaskStoreSalesModule (расписание, воркер, прогрев)',
            KpiTaskStoreSalesModule,
        ],
    ])('%s: все зависимости закрыты', (_name, module) => {
        expect(missingDependencies(module as Ctor, GLOBALS)).toEqual([]);
    });

    it('контроллеров нет; короткая дочитка для потребителей — в экспортах модуля проходов', () => {
        expect(metadataList(KpiTaskStoreLoadModule, 'controllers')).toEqual([]);
        expect(metadataList(KpiTaskStoreSalesModule, 'controllers')).toEqual(
            [],
        );
        expect(metadataList(KpiTaskStoreLoadModule, 'exports')).toContain(
            KpiTaskStoreEntryDeltaService,
        );
    });
});
