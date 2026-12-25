import { Module } from '@nestjs/common';
import { VendorSettingsModule } from '@lib/portal-lib/store/vendor-settings/vendor-settings.module';
import { ConfigModule } from '@nestjs/config';
import { LoggerModule } from '@lib/logger';
import { PortalSessionApiModule } from '@lib/auth';
import { FirstLoadMetricsHttpModule, MetricsModule } from '@lib/metrics';
import { QueueMetricsModule, QueueNames } from '@lib/queue';
import { ScheduleModule } from '@nestjs/schedule';
import { EventEmitterModule } from '@nestjs/event-emitter';

import { GlobalExceptionFilter, HealthModule } from '@/core';
import { PrismaModule } from '@/core/prisma/prisma.module';
import { TelegramModule } from '@lib/telegram/telegram.module';
import { BxDepartmentModule } from '@lib/bx-department';
import { AppCacheModule } from '@lib/app-cache';

import { ReportModule } from './report';
import { DownloadModule } from './download';
import { AirtimeModule } from './airtime';
import { UserReportModule } from './user-report';
import { ReportSettingsModule } from './report-settings';
import { SalesFinanceModule } from './sales-finance';
import { ShareLinkModule } from './share-link';
import { PbxFieldsModule } from './pbx-fields';
import { PlansModule } from './plans';
import { AiAnalyticsModule } from './ai-analytics';
import { DigestModule } from './digest';
import { PortalViewModule } from './portal-view';
import { PortalSessionViewAsModule } from './portal-session-view-as';
import { DataImportModule } from './data-import';
import { DayStoreModule } from './day-store';
import { KpiSheetSalesModule } from './kpi-sheet';
import { KpiTaskStoreSalesModule } from './task-store';

/**
 * Корневой модуль приложения kpi-report-sales.
 *
 * Самодостаточное приложение монорепозитория: поднимает только ту
 * инфраструктуру, которая нужна доменным модулям (Config, Schedule,
 * EventEmitter, Prisma — @Global, Telegram для уведомлений глобального
 * фильтра ошибок), и подключает feature-модули — по одному на тег Swagger:
 *
 *   ReportModule         → «Sales Report»
 *   DownloadModule       → «KPI Sales Report Download»
 *   AirtimeModule        → «Sales Airtime»
 *   UserReportModule     → «Sales Report» (ручка sales-user-report)
 *   ReportSettingsModule → «Report Settings» / «UI Settings»
 *   SalesFinanceModule   → «Sales Finance»
 *   PbxFieldsModule      → «PBX Fields» (метаданные + запись pbx-полей)
 *   PlansModule          → «Sales Plans» (планы руководителя)
 *   AiAnalyticsModule    → «Sales AI Analytics» (AI-аналитика ОП, Фаза 1a)
 *   DigestModule         → «Sales Report» (ручки kpi-report/digest/*: дневной дайджест)
 *   PortalViewModule     → «Sales Report» (ручки kpi-report/portal-view/*: «Настройки отчёта» портала)
 *   DataImportModule     → «Data Import» (загрузка базы клиентов: шаблон, предпросмотр)
 *   DayStoreModule       → без ручек (хранилище показателей KPI по дням: ночная
 *                          перечитка, воркер загрузки, сверка отчёта; ручки — в админке)
 *   KpiSheetSalesModule  → без ручек (запись KPI в Google-таблицу клиента: ночь,
 *                          сегодня по часу, снимок просрочек, воркер; ручки — в админке)
 *   KpiTaskStoreSalesModule → без ручек (задачи группы обзвона в нашей базе: ночная
 *                          перечитка, дочитка днём, воркер; ручки — в админке)
 *
 * BxDepartmentModule подключён, чтобы эндпоинты отделов/команд Bitrix
 * были доступны и из этого приложения (как в event-sales).
 *
 * ВАЖНО про Swagger-изоляцию: сюда НЕЛЬЗЯ импортировать сервисные модули
 * ради их провайдеров (Token/Secret/PortalStore/BitrixSetupInstall и т.п.) —
 * вместе с провайдерами Nest затянет их controllers, и чужие роуты утекут
 * в Swagger этого приложения. Нужен сервис из такого модуля — импортируй
 * только его *ServiceModule без контроллеров.
 *
 * Свой .env (apps/kpi-report-sales/.env) расширяет/переопределяет корневой .env:
 * значения из app-окружения имеют приоритет (загружается первым в envFilePath).
 */
@Module({
    imports: [
        // Настройки вендора из админки (прокси за рубеж, ключи AI) для библиотек этого приложения.
        VendorSettingsModule,
        ConfigModule.forRoot({
            isGlobal: true,
            envFilePath: ['apps/kpi-report-sales/.env', '.env'],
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
        LoggerModule.forRoot({ appName: 'kpi-report-sales' }),
        MetricsModule.forRoot({ appName: 'kpi-report-sales' }),
        // Замеры первой загрузки с фронта: POST telemetry/first-load.
        FirstLoadMetricsHttpModule,
        // Очереди, которые считает это приложение: ожидание, время, глубина.
        QueueMetricsModule.forRoot({
            queues: [
                QueueNames.SALES_KPI_REPORT,
                QueueNames.KPI_DAY_STORE,
                QueueNames.KPI_TASK_STORE,
                QueueNames.KPI_GOOGLE_SHEET,
            ],
        }),
        ScheduleModule.forRoot(),
        EventEmitterModule.forRoot(),
        HealthModule,
        PrismaModule,
        TelegramModule,

        // Feature-модули (по тегу Swagger)
        ReportModule,
        DownloadModule,
        AirtimeModule,
        UserReportModule,
        ReportSettingsModule,
        SalesFinanceModule,
        ShareLinkModule,
        PbxFieldsModule,
        PlansModule,
        AiAnalyticsModule,
        DigestModule,
        // «Настройки отчёта» портала: вкладки, графики, основные бейджи.
        // В корне, а не внутри AI-аналитики: ручки нужны и там, где AI
        // портала выключен.
        PortalViewModule,
        // «Загрузка данных»: импорт базы клиентов (шаблон, предпросмотр).
        DataImportModule,
        // Хранилище показателей KPI по дням (этап 1а): ночная перечитка,
        // воркер загрузки и сверка отчёта; контроллеров нет.
        DayStoreModule,
        // Запись KPI в Google-таблицу клиента: расписание, снимок «Просрочено
        // на конец дня», воркер очереди kpi-google-sheet; контроллеров нет.
        KpiSheetSalesModule,
        // Задачи группы обзвона в нашей базе: расписание (ночь 03:30,
        // дочитка днём), воркер очереди kpi-task-store; контроллеров нет.
        KpiTaskStoreSalesModule,
        // Обмен AUTH_ID фрейма на portal-context JWT (POST auth/portal-session)
        // для guard'а мутирующих ручек ai-analytics (PORTAL_SESSION_GUARD_MODE).
        PortalSessionApiModule,
        // «Смотреть как…»: guard сессии пропускает чужой requesterUserId от
        // суперпользователя вендора (@Global — порт виден guard'у в каждом
        // модуле с PortalSessionModule).
        PortalSessionViewAsModule,

        // from shared: эндпоинты отделов/команд Bitrix наружу
        BxDepartmentModule,

        // Центральный кэш (Redis + app_cache): сервис глобально + инспекция
        AppCacheModule,
    ],
    providers: [GlobalExceptionFilter],
})
export class KpiReportSalesModule {}
