import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { KonstructorInvoiceModule } from './modules/konstructor-invoice';
import { KonstructorInvoiceApiModule } from './modules/konstructor-invoice-api';
import { RequisitesLookupModule } from './modules/requisites-lookup';
import { OnecExchangeModule } from './modules/onec-exchange/onec-exchange.module';
import { AprilConnectHealthModule } from './modules/april-connect-health';
import { VendorSettingsModule } from '@lib/portal-lib/store/vendor-settings/vendor-settings.module';
import { ConfigModule } from '@nestjs/config';
import { LoggerModule } from '@lib/logger';
import { FirstLoadMetricsHttpModule, MetricsModule } from '@lib/metrics';
import { GlobalExceptionFilter, HealthModule } from '@lib/core';
import { PrismaModule } from '@lib/core/prisma/prisma.module';
import { TelegramModule } from '@lib/telegram/telegram.module';

import { KonstructorModule } from './konstructor.module';
import { OfferWordModule } from './offer-word/offer-word.module';
import { OfferWordWorkerModule } from './offer-word/offer-word-worker.module';
import { LegacyQueueDrainModule } from './modules/legacy-queue-drain/legacy-queue-drain.module';
import { OfferPdfModule } from './offer-pdf/offer-pdf.module';
import { DocumentSupplyReportModule } from './document-supply-report/document-supply-report.module';
import { ZakupkiSettingsModule } from './modules/zakupki-settings/zakupki-settings.module';
import { KonstructorAppSettingsModule } from './modules/app-settings/app-settings.module';
import { PublicLinkModule } from './modules/public-link/public-link.module';
// Сессия портала для фрейма: обмен AUTH_ID на JWT (POST auth/portal-session)
import { PortalSessionApiModule } from '@lib/auth';
// Справочник шаблонов отчёта о поставке (CRUD для админки). Подбор шаблона
// при генерации живёт в общем резолвере document-template, здесь — только
// ведение справочника; строка шаблона в этом домене опциональна.
import { SupplyReportTemplateModule } from './modules/supply-report-template';
// Слои доставки konstructor-роутов: контроллеры вынесены из сервисных
// модулей, чтобы не утекать в Swagger других приложений
// (ai/rules/app-api-surface.md), поэтому подключаются здесь явно.
import { ProviderPublicModule } from '@lib/portal-lib/konstructor/provider';
import { TemplateBasePublicModule } from '@lib/portal-lib/konstructor/template-base';
// Счётчики номеров документов (document-counter/next|peek|preview|current и admin):
// тот же модуль, что в pbx-install. Легаси-фронт берёт здесь номер счёта
// (next/:rqId/invoice), который старая сборка back.april-app.ru отдавала сама.
// Из зависимостей модулю нужен только Prisma — он @Global.
import { DocumentCounterModule } from '@lib/portal-lib/konstructor';
// CRUD шаблонов договора (contract-templates/*). Подключается здесь, а не
// в KonstructorModule: контроллер нужен только konstructor-приложению, и
// так его роуты не утекают в Swagger остальных приложений
// (ai/rules/app-api-surface.md).
import { ContractTemplateModule } from './modules/contract-template';
// Отдел продаж портала (bitrix/department/sales): легаси-конструктор уже
// зовёт его на этом хосте, а админке он нужен для выбора пользователя,
// от лица которого настраиваются шаблоны КП.
import { BxDepartmentModule } from '@lib/bx-department/bx-department.module';
import { AppCacheModule } from '@lib/app-cache';
// Реквизиты компании (rq/get_rq|store_rq|update_address|case): тот же модуль,
// что в apps/rq; фронт конструктора ходит сюда через nest-konstructor-api.
import { RqModule } from '@lib/rq-lib';
// Read-only роуты «какой шаблон будет выбран и почему» + диагностика
// неоднозначности (konstructor/templates/resolve/*, /diagnostics/ambiguous).
// Только контроллер: сам резолвер живёт в DocumentTemplateModule, который
// подключается сервисно там, где нужен подбор при генерации. Раскол —
// по ai/rules/app-api-surface.md, иначе эти роуты утекут в Swagger
// приложений, тянущих konstructor транзитом.
import { DocumentTemplatePublicModule } from '@lib/portal-lib/konstructor/document-template';

/**
 * Корневой модуль приложения konstructor (конструктор документов).
 *
 * Самодостаточное приложение монорепозитория: поднимает инфраструктуру
 * (Config, Prisma — @Global, Telegram для уведомлений глобального фильтра
 * ошибок) и доменные модули конструктора: KonstructorModule (договоры,
 * КП, закупки, поставки), OfferWordModule (генерация word/pdf) и
 * DocumentSupplyReportModule (отчёты по поставкам).
 *
 * Свой .env (apps/konstructor/.env) расширяет/переопределяет корневой .env:
 * значения из app-окружения имеют приоритет (загружается первым в envFilePath).
 */
@Module({
    imports: [
        // Настройки вендора из админки (прокси за рубеж, ключи AI) для библиотек этого приложения.
        VendorSettingsModule,
        ConfigModule.forRoot({
            isGlobal: true,
            envFilePath: ['apps/konstructor/.env', '.env'],
            ignoreEnvFile: false,
            load: [
                () => ({
                    REDIS_URL: process.env.REDIS_URL,
                    REDIS_HOST: process.env.REDIS_HOST,
                    REDIS_PORT: process.env.REDIS_PORT,
                    REDIS_USER: process.env.REDIS_USER,
                    REDIS_PASSWORD: process.env.REDIS_PASSWORD,
                }),
            ],
        }),
        LoggerModule.forRoot({ appName: 'konstructor' }),
        MetricsModule.forRoot({ appName: 'konstructor' }),
        // Замеры первой загрузки с фронта: POST telemetry/first-load.
        FirstLoadMetricsHttpModule,
        PrismaModule,
        TelegramModule,
        HealthModule,
        // Кроны приложения: подстраховка сервисной сделки после поставки
        // (supply/init-deal, konstructor-init-deal-rescue), чистка
        // протухшего app_cache (AppCacheService, app-cache-purge) и
        // ежедневная проверка сервера оплат (konstructor-april-connect-health).
        ScheduleModule.forRoot(),
        // События приложения внутри процесса: генерация КП бросает «счета
        // выданы», журнал выданных счетов их слушает (konstructor-invoice).
        EventEmitterModule.forRoot(),
        KonstructorInvoiceModule,
        // вкладка «Счета» конструктора: ручки konstructor/invoices/* (только
        // здесь, не в admin: иначе контроллер попадёт в её Swagger)
        KonstructorInvoiceApiModule,
        // реквизиты клиента по ИНН и БИК (DaData): ручки konstructor/requisites/*
        RequisitesLookupModule,
        // обмен с 1С бухгалтера: ручки onec/* и воркер оплат
        OnecExchangeModule,
        // сервер ссылок на оплату (april-connect): проверка раз в день в 09:00 МСК
        AprilConnectHealthModule,
        KonstructorModule,
        OfferWordModule,
        // Воркеры очередей КП и превью — только здесь, не в admin
        // (admin импортирует OfferWordModule ради ручек, но не слушает очереди)
        OfferWordWorkerModule,
        // Временно: дочитывает старую общую очередь 'konstructor' после
        // выкатки разделения очередей (удалить через неделю)
        LegacyQueueDrainModule,
        // КП в PDF из JSX-шаблонов: без Word и Gotenberg, данные те же
        OfferPdfModule,
        DocumentSupplyReportModule,
        // «3 КП для торгов»: настройки поставщиков 1/2 (замена Laravel zakupki/*)
        ZakupkiSettingsModule,
        // портальные настройки приложения для фрейма (флаги вроде zakupki_enabled)
        KonstructorAppSettingsModule,
        // публичный конструктор по отзываемой ссылке (выдача из админки)
        PublicLinkModule,
        // фрейм обменивает AUTH_ID Битрикса на токен портала; init требует его
        PortalSessionApiModule,
        SupplyReportTemplateModule,
        ProviderPublicModule,
        TemplateBasePublicModule,
        DocumentCounterModule,
        ContractTemplateModule,
        BxDepartmentModule,
        DocumentTemplatePublicModule,
        // Центральный кэш настроек (Redis + app_cache): поставщик по умолчанию,
        // опции КП и прочие пользовательские настройки конструктора
        AppCacheModule,
        RqModule,
    ],
    providers: [GlobalExceptionFilter],
})
export class KonstructorAppModule {}
