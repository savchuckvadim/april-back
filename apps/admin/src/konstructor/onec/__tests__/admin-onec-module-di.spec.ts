import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { findMissingDependenciesDeep } from '@lib/core/testing/module-di-deep';
import { PrismaService } from 'src/core/prisma';
import { OnecExchangeModule } from '@app/konstructor/modules/onec-exchange/onec-exchange.module';
import { OnecCatalogModule } from '@app/konstructor/modules/onec-catalog';
import { InvoiceNumberGuardModule } from '@app/konstructor/modules/invoice-number-guard';
import { KonstructorInvoiceModule } from '@app/konstructor/modules/konstructor-invoice';
import { KonstructorInvoiceApiModule } from '@app/konstructor/modules/konstructor-invoice-api';
import { AdminInvoicesModule } from '../../invoices/admin-invoices.module';
import { AdminOnecModule } from '../admin-onec.module';

/**
 * Графы модулей обмена с 1С собираются: каждому провайдеру и контроллеру
 * хватает зависимостей из своих импортов (ConfigModule и PrismaModule в
 * приложениях глобальные). Сборка такое не ловит — без теста падение
 * вылезло бы на старте приложения.
 */
describe('модули обмена с 1С: граф зависимостей', () => {
    it.each([
        ['AdminOnecModule (админка)', AdminOnecModule],
        ['OnecExchangeModule (konstructor)', OnecExchangeModule],
        ['OnecCatalogModule', OnecCatalogModule],
        ['InvoiceNumberGuardModule', InvoiceNumberGuardModule],
        // журнал счетов: комментарий в сделку и Диск идут через PBXModule
        ['KonstructorInvoiceModule', KonstructorInvoiceModule],
        ['AdminInvoicesModule (админка)', AdminInvoicesModule],
        // вкладка «Счета» конструктора: контроллер и guard сессии портала
        ['KonstructorInvoiceApiModule', KonstructorInvoiceApiModule],
    ])('%s', (_name, module) => {
        expect(
            findMissingDependenciesDeep(module, [ConfigService, PrismaService]),
        ).toEqual([]);
    });
});
