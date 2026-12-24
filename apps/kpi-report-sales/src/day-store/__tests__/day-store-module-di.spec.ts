import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { AppCacheService } from '@lib/app-cache';
import { PrismaService } from '@/core/prisma/prisma.service';
import { WsService } from '@/core/ws';
import { RedisModule } from '@/core/redis/redis.module';
import { KpiDayStoreAdminModule, KpiDayStoreModule } from '@lib/kpi-day-store';
import {
    metadataList,
    missingDependencies,
    type Ctor,
} from '../../ai-analytics/__tests__/fixtures/module-di.util';
import { ReportModule } from '../../report/report.module';
import { AirtimeModule } from '../../airtime/airtime.module';
import { ShareLinkModule } from '../../share-link/share-link.module';
import { DayStoreCheckDispatchModule } from '../day-store-check-dispatch.module';
import { DayStoreLoadModule } from '../day-store-load.module';
import { DayStoreReportSourceModule } from '../day-store-report-source.module';
import { DayStoreModule } from '../day-store.module';
import { DigestModule } from '../../digest/digest.module';
import { PortalBackgroundLaneModule } from '../../portal-background-lane';

/**
 * Статическая проверка DI-графа хранилища показателей по дням (без
 * поднятия Nest): каждая зависимость конструктора провайдера и
 * контроллера закрыта своими провайдерами, экспортами импортов или
 * глобальными (PrismaModule, WsModule, AppCacheModule, ConfigModule —
 * @Global в корне приложения).
 * Ручки хранилища — только в админ-модуле, сервисные модули без них.
 */
const GLOBALS: Ctor[] = [
    PrismaService,
    WsService,
    AppCacheService,
    ConfigService,
];

describe('DI хранилища показателей по дням', () => {
    it.each([
        ['KpiDayStoreModule', KpiDayStoreModule],
        ['KpiDayStoreAdminModule', KpiDayStoreAdminModule],
        ['DayStoreModule', DayStoreModule],
        ['DayStoreCheckDispatchModule', DayStoreCheckDispatchModule],
        [
            'DayStoreLoadModule (наполнение: записи и телефония)',
            DayStoreLoadModule,
        ],
        [
            'DayStoreReportSourceModule (числа отчёта из хранилища)',
            DayStoreReportSourceModule,
        ],
        ['ReportModule (воркер отчёта со сверкой и хранилищем)', ReportModule],
        ['ShareLinkModule (снимок ссылки из хранилища)', ShareLinkModule],
        ['AirtimeModule (эфир из хранилища)', AirtimeModule],
        [
            'PortalBackgroundLaneModule (фоновая полоса портала)',
            PortalBackgroundLaneModule,
        ],
        ['DigestModule (фон дайджеста уступает дочитке)', DigestModule],
    ])('%s: все зависимости закрыты', (_name, module) => {
        expect(missingDependencies(module as Ctor, GLOBALS)).toEqual([]);
    });

    it('фоновая полоса — нейтральный модуль: без контроллеров, без импорта day-store и digest', () => {
        expect(metadataList(PortalBackgroundLaneModule, 'controllers')).toEqual(
            [],
        );
        expect(metadataList(PortalBackgroundLaneModule, 'imports')).toEqual([
            RedisModule,
        ]);
    });

    it('контроллеры — только у админ-модуля', () => {
        expect(metadataList(KpiDayStoreModule, 'controllers')).toEqual([]);
        expect(metadataList(DayStoreModule, 'controllers')).toEqual([]);
        expect(
            metadataList(DayStoreCheckDispatchModule, 'controllers'),
        ).toEqual([]);
        expect(metadataList(DayStoreLoadModule, 'controllers')).toEqual([]);
        expect(metadataList(DayStoreReportSourceModule, 'controllers')).toEqual(
            [],
        );
        expect(
            metadataList(KpiDayStoreAdminModule, 'controllers').map(
                controller => controller.name,
            ),
        ).toEqual(['KpiDayStoreAdminController']);
    });
});
