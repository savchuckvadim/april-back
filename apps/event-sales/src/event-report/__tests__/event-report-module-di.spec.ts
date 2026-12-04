import 'reflect-metadata';
import { AppCacheService } from '@lib/app-cache';
import { findMissingModuleDependencies } from '@lib/core/testing/module-di';
import { EventReportModule } from '../event-report.module';
import { EventReportTmcModule } from '../../event-report-tmc/event-report-tmc.module';

/** AppCacheServiceModule — @Global и импортирован корнем event-sales. */
const GLOBALS = [AppCacheService];

/**
 * Проводка после выноса статуса операции, замка дела и журнала отчёта в
 * @lib/event-report-flow (04.12.2026): воркер отчёта, приём, согласование
 * ТМЦ и воркер «Дослать KPI» берут их из EventReportFlowModule — забытый
 * импорт виден только при старте приложения.
 */
describe('DI-граф отчёта «Звонков»', () => {
    it.each([
        ['EventReportModule', EventReportModule],
        ['EventReportTmcModule', EventReportTmcModule],
    ])(
        '%s: все зависимости провайдеров и контроллеров на месте',
        (_name, module) => {
            expect(findMissingModuleDependencies(module, GLOBALS)).toEqual([]);
        },
    );
});
