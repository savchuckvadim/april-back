import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { AuthModule } from '@lib/auth';
import { TelegramService } from '@lib/telegram';
import { EgressProxyModule } from '@lib/egress-proxy';
import { MarketplaceCoreModule } from '@lib/marketplace-core';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings/portal-app-settings.module';
import { QueueModule } from '@lib/queue';
import { RedisModule } from '@/core/redis/redis.module';
import { MarketplaceInstallController } from './controllers/marketplace-install.controller';
import { MarketplaceRouterController } from './controllers/marketplace-router.controller';
import { MarketplaceEventController } from './controllers/marketplace-event.controller';
import { MarketplaceAdminController } from './controllers/marketplace-admin.controller';
import { MarketplaceSessionController } from './controllers/marketplace-session.controller';
import { MarketplaceOnboardingController } from './controllers/marketplace-onboarding.controller';
import { MarketplaceCabinetController } from './controllers/marketplace-cabinet.controller';
import { MarketplaceInstallService } from './services/marketplace-install.service';
import { MarketplaceRouterService } from './services/marketplace-router.service';
import { MarketplaceLifecycleService } from './services/marketplace-lifecycle.service';
import { MarketplacePlacementSyncService } from './services/marketplace-placement-sync.service';
import { MarketplacePlacementReader } from './services/marketplace-placement.reader';
import { MarketplaceEventSyncService } from './services/marketplace-event-sync.service';
import { MarketplaceAdminService } from './services/marketplace-admin.service';
import { MarketplaceProductService } from './services/marketplace-product.service';
import { MarketplaceSessionService } from './services/marketplace-session.service';
import { MarketplaceOnboardingService } from './services/marketplace-onboarding.service';
import { MarketplaceCabinetService } from './services/marketplace-cabinet.service';
import { MarketplaceInviteService } from './services/marketplace-invite.service';
import { MarketplaceLocalAppService } from './services/marketplace-local-app.service';
import { MarketplaceAppOpenService } from './services/marketplace-app-open.service';
import { MarketplaceOpenTokenService } from './services/marketplace-open-token.service';
import { MarketplaceRequestVerifierService } from './services/marketplace-request-verifier.service';
import { MarketplaceVendorNotifierService } from './services/marketplace-vendor-notifier.service';
import { PortalRenameReporterService } from './services/portal-rename-reporter.service';
import { MarketplaceInstallRepository } from './persistence/marketplace-install.repository';
import { MarketplaceClientRepository } from './persistence/marketplace-client.repository';
import { KnownPortalRepository } from './persistence/known-portal.repository';
import { PortalSessionGuard } from './lib/portal-session.guard';
import { MarketplaceBxClient } from './clients/marketplace-bx.client';
import { BitrixAuthServerClient } from './clients/bitrix-auth-server.client';
import { BitrixRequestLoggerMiddleware } from './lib/bitrix-request-logger.middleware';
import { AdminKeyGuard } from './lib/admin-key.guard';

/**
 * Модуль маркетплейс-приложения «Менеджер Гарант».
 *
 * Способов подключения два, и код у них общий:
 *  - приложение из Маркета — одна карточка и одна пара ключей на все
 *    порталы; готово, сейчас выключено (MARKETPLACE_SHARED_APP_ENABLED);
 *  - локальное приложение — клиент создаёт его у себя в Битрикс24, ключи
 *    свои у каждого портала; им подключаем сейчас.
 * Чем они отличаются и где код их различает — README.md, раздел 1.1.
 *
 * Полный install-флоу на СОБСТВЕННЫХ таблицах (marketplace_installs,
 * portal_products, marketplace_install_components, bitrix_app_events);
 * легаси bitrix_apps/bitrix_tokens и apps/cabinet
 * не используются и не трогаются.
 *
 * Контроллеры:
 *  - install: установка (оба канала) + пайплайн event.bind/placement.bind
 *  - router: открытия приложения → токены → redirect в кабинет; прежние
 *    привязки виджетов → страница «вкладку нужно обновить»
 *  - event: события жизненного цикла (guard по application_token)
 *
 * PrismaService — из глобального PrismaModule (подключён в AppModule).
 */
@Module({
    imports: [
        // forIssuer: ТОЛЬКО AuthTokenService (portal-context JWT на общем
        // AUTH_JWT_SECRET) — без контроллера /auth/* и без глобальных гардов
        // (эндпоинты маркетплейса должны оставаться открытыми для Битрикса).
        AuthModule.forIssuer(),
        RedisModule,
        // Токен-рефреш и общие статусы компонентов (общая либа с pbx-install)
        MarketplaceCoreModule,
        // Очередь provisioning pbx-сущностей (продюсер; воркер — pbx-install)
        QueueModule,
        // «Общие настройки портала»: режим авторизации нового портала
        // (установка) и список виджетов (admin refresh привязок)
        PortalAppSettingsModule,
        // HttpModule и EgressProxyModule — для TelegramService (см. providers):
        // api.telegram.org с российских серверов доступен только через
        // исходящий прокси, без него сервис не соберётся — и это правильно.
        HttpModule,
        EgressProxyModule,
    ],
    controllers: [
        MarketplaceInstallController,
        MarketplaceRouterController,
        MarketplaceEventController,
        MarketplaceSessionController,
        MarketplaceOnboardingController,
        MarketplaceCabinetController,
        MarketplaceAdminController,
    ],
    providers: [
        MarketplaceRequestVerifierService,
        PortalRenameReporterService,
        MarketplaceVendorNotifierService,
        MarketplaceInstallService,
        MarketplaceAppOpenService,
        MarketplaceOpenTokenService,
        MarketplaceRouterService,
        MarketplaceLifecycleService,
        MarketplacePlacementSyncService,
        MarketplacePlacementReader,
        MarketplaceEventSyncService,
        MarketplaceAdminService,
        MarketplaceProductService,
        MarketplaceSessionService,
        MarketplaceOnboardingService,
        MarketplaceCabinetService,
        MarketplaceInviteService,
        MarketplaceLocalAppService,
        MarketplaceInstallRepository,
        MarketplaceClientRepository,
        KnownPortalRepository,
        MarketplaceBxClient,
        BitrixAuthServerClient,
        AdminKeyGuard,
        PortalSessionGuard,
        // TelegramService как провайдер (НЕ TelegramModule: его контроллер
        // открыл бы публичную ручку отправки на api.pbx). Оживляет
        // @Optional-уведомления вендору (MarketplaceVendorNotifierService).
        TelegramService,
    ],
    exports: [MarketplaceInstallService, MarketplaceRouterService],
})
export class MarketplaceModule implements NestModule {
    /**
     * Сквозной лог всех входящих запросов от Битрикса (живой тест установки):
     * что прислали (body/query с маскированными токенами) и что мы ответили.
     */
    configure(consumer: MiddlewareConsumer): void {
        consumer
            .apply(BitrixRequestLoggerMiddleware)
            .forRoutes('bitrix-marketplace');
    }
}
