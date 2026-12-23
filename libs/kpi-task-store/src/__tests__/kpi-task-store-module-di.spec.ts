import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '@lib/core/prisma';
import { findMissingDependenciesDeep } from '@lib/core/testing/module-di-deep';
import { KpiTaskStoreAdminModule } from '../admin/kpi-task-store-admin.module';
import { KpiTaskStoreAdminController } from '../admin/kpi-task-store.admin.controller';
import { KpiTaskStoreModule } from '../kpi-task-store.module';

const controllersOf = (module: object): unknown[] =>
    (Reflect.getMetadata('controllers', module) as unknown[] | undefined) ?? [];

/**
 * DI-граф хранилища задач без поднятия Nest: все зависимости сервисов и
 * контроллера закрыты (ConfigModule и PrismaModule в приложениях
 * глобальные). Ручки — только в админ-модуле (ai/rules/app-api-surface.md).
 */
describe('DI хранилища задач группы обзвона', () => {
    it.each([
        ['KpiTaskStoreModule', KpiTaskStoreModule],
        ['KpiTaskStoreAdminModule', KpiTaskStoreAdminModule],
    ])('%s: все зависимости закрыты', (_name, module) => {
        expect(
            findMissingDependenciesDeep(module, [ConfigService, PrismaService]),
        ).toEqual([]);
    });

    it('контроллер — только у админ-модуля', () => {
        expect(controllersOf(KpiTaskStoreModule)).toEqual([]);
        expect(controllersOf(KpiTaskStoreAdminModule)).toEqual([
            KpiTaskStoreAdminController,
        ]);
    });
});
