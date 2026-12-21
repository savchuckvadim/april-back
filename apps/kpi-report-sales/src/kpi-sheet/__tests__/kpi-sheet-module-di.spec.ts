import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { AppCacheService } from '@lib/app-cache';
import { GoogleSheetsModule } from '@lib/google-sheets';
import { KpiSheetAdminModule, KpiSheetModule } from '@lib/kpi-sheet';
import { PrismaService } from '@/core/prisma/prisma.service';
import { WsService } from '@/core/ws';
import {
    metadataList,
    missingDependencies,
    type Ctor,
} from '../../ai-analytics/__tests__/fixtures/module-di.util';
import { KpiSheetSalesModule } from '../kpi-sheet-sales.module';

/**
 * Статическая проверка DI-графа записи в Google-таблицу (без поднятия
 * Nest): зависимости конструкторов закрыты своими провайдерами,
 * экспортами импортов или глобальными (Prisma, WS, AppCache, Config —
 * @Global в корне приложения). Ручки — только у админ-модуля
 * (ai/rules/app-api-surface.md), воркер и расписание — без контроллеров.
 */
const GLOBALS: Ctor[] = [
    PrismaService,
    WsService,
    AppCacheService,
    ConfigService,
];

describe('DI записи KPI в Google-таблицу', () => {
    it.each([
        ['GoogleSheetsModule (транспорт Google)', GoogleSheetsModule],
        ['KpiSheetModule (контракт admin и kpi-report-sales)', KpiSheetModule],
        ['KpiSheetAdminModule (ручки админки)', KpiSheetAdminModule],
        [
            'KpiSheetSalesModule (воркер, расписание, строки дня)',
            KpiSheetSalesModule,
        ],
    ])('%s: все зависимости закрыты', (_name, module) => {
        expect(missingDependencies(module as Ctor, GLOBALS)).toEqual([]);
    });

    it('контроллеры — только у админ-модуля', () => {
        expect(metadataList(GoogleSheetsModule, 'controllers')).toEqual([]);
        expect(metadataList(KpiSheetModule, 'controllers')).toEqual([]);
        expect(metadataList(KpiSheetSalesModule, 'controllers')).toEqual([]);
        expect(
            metadataList(KpiSheetAdminModule, 'controllers').map(
                controller => controller.name,
            ),
        ).toEqual(['KpiSheetAdminController']);
    });
});
