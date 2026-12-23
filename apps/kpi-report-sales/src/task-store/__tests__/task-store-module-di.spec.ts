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
import { KpiTaskStoreSource } from '../source/kpi-task-store.source';
import { KpiTaskStoreSourceModule } from '../source/task-store-source.module';
import { ReportModule } from '../../report/report.module';
import { DigestModule } from '../../digest/digest.module';
import { KpiSheetSalesModule } from '../../kpi-sheet/kpi-sheet-sales.module';
import { ShareLinkModule } from '../../share-link/share-link.module';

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
        [
            'KpiTaskStoreSourceModule (порт для потребителей)',
            KpiTaskStoreSourceModule,
        ],
        ['ReportModule (отчёт «Просрочено (задачи)»)', ReportModule],
        ['DigestModule (дайджест и список за числом)', DigestModule],
        ['KpiSheetSalesModule (лист Google)', KpiSheetSalesModule],
        ['ShareLinkModule (снимок публичной ссылки)', ShareLinkModule],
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
        expect(metadataList(KpiTaskStoreSourceModule, 'controllers')).toEqual(
            [],
        );
        expect(metadataList(KpiTaskStoreSourceModule, 'exports')).toEqual([
            KpiTaskStoreSource,
        ]);
    });
});
