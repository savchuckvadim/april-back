import { HttpModule } from '@nestjs/axios';
import { MailModule } from '@lib/mail';
import { Module } from '@nestjs/common';
import { BitrixServiceFactoryModule } from '@lib/bitrix/bitrix-service-factory.module';
import { MarketplaceCoreModule } from '@lib/marketplace-core';
import { CabinetModule } from './cabinet.module';
import { PortalEmployeesModule } from '@lib/bx-department/portal-employees.module';
import { CabinetAuthController } from './controllers/cabinet-auth.controller';
import { CabinetEmailConfirmController } from './controllers/cabinet-email-confirm.controller';
import { CabinetPasswordChangeController } from './controllers/cabinet-password-change.controller';
import { CabinetPortalsController } from './controllers/cabinet-portals.controller';
import { CabinetMembersController } from './controllers/cabinet-members.controller';
import { CabinetFrameController } from './controllers/cabinet-frame.controller';
import { CabinetTelegramController } from './controllers/cabinet-telegram.controller';
import { CabinetBitrixAppController } from './controllers/cabinet-bitrix-app.controller';
import { CabinetPortalKeysController } from './controllers/cabinet-portal-keys.controller';
import { CabinetPortalKeysService } from './portals/cabinet-portal-keys.service';
import { BitrixWebhookProbe } from './portals/bitrix-webhook.probe';
import { PortalWebhookCheckAdminController } from './admin/webhook-check/portal-webhook-check.admin.controller';
import { PortalWebhookCheckService } from './admin/webhook-check/portal-webhook-check.service';
import { PortalStoreModule } from '@lib/portal-lib/store/portal-store.module';
import { CabinetAdminController } from './admin/cabinet-admin.controller';
import { CabinetBitrixAppAdminController } from './admin/cabinet-bitrix-app.admin.controller';
import { CabinetChecksAdminController } from './admin/cabinet-checks.admin.controller';
import { CabinetGuideAdminController } from './admin/cabinet-guide.admin.controller';
import { CabinetOrganizationAdminController } from './admin/cabinet-organization.admin.controller';
import { CabinetGuideService } from './guide/cabinet-guide.service';
import { CabinetCorsProbe } from './guide/cabinet-cors.probe';
import { PBXModule } from '@lib/pbx/pbx.module';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings/portal-app-settings.module';
import { CabinetAuthModeAdminController } from './admin/auth-mode/cabinet-auth-mode.admin.controller';
import { CabinetAuthModeService } from './admin/auth-mode/cabinet-auth-mode.service';
import { CabinetConnectionFlowAdminController } from './admin/connection-flow/cabinet-connection-flow.admin.controller';
import { CabinetConnectionFlowService } from './admin/connection-flow/cabinet-connection-flow.service';
import { ConnectionFlowFactsReader } from './admin/connection-flow/connection-flow-facts.reader';
import { CabinetConnectionBoardService } from './admin/connections/cabinet-connection-board.service';
import { CabinetConnectionOwnerService } from './admin/connections/cabinet-connection-owner.service';
import { CabinetConnectionStartService } from './admin/connections/cabinet-connection-start.service';
import { CabinetConnectionsAdminController } from './admin/connections/cabinet-connections.admin.controller';
import { CabinetFeaturesAdminController } from './admin/features/cabinet-features.admin.controller';
import { CabinetFeaturesService } from './admin/features/cabinet-features.service';
import { CabinetPeopleAddService } from './admin/people/cabinet-people-add.service';
import { CabinetPeopleAdminController } from './admin/people/cabinet-people.admin.controller';
import { CabinetPeopleLinksService } from './admin/people/cabinet-people-links.service';
import { CabinetPeopleListsService } from './admin/people/cabinet-people-lists.service';
import { CabinetPeopleReadService } from './admin/people/cabinet-people-read.service';
import { CabinetPeopleUpdateService } from './admin/people/cabinet-people-update.service';
import { PortalRegistrationModule } from '@lib/portal-lib/store/registration';
import { ClientTelegramWebhookController } from './telegram/webhook/client-telegram-webhook.controller';
import { ClientTelegramWebhookGuard } from './telegram/webhook/client-telegram-webhook.guard';
import { ClientTelegramWebhookRegistrar } from './telegram/webhook/client-telegram-webhook.registrar';

/**
 * Ручки кабинета для клиента (сайт и фрейм) — подключается в apps/cabinet, а
 * до переключения адреса и в apps/pbx. Импорты — только сервисные модули, без
 * чужих ручек (правило ai/rules/app-api-surface.md):
 * MarketplaceCoreModule — «Подключение Битрикс24» (ключи локального
 * приложения и их проверка), BitrixServiceFactoryModule — проверка вебхука.
 */
@Module({
    imports: [
        CabinetModule,
        MarketplaceCoreModule,
        BitrixServiceFactoryModule,
        PortalStoreModule,
    ],
    controllers: [
        CabinetAuthController,
        CabinetEmailConfirmController,
        CabinetPasswordChangeController,
        CabinetPortalsController,
        CabinetMembersController,
        CabinetFrameController,
        CabinetTelegramController,
        CabinetBitrixAppController,
        CabinetPortalKeysController,
    ],
    providers: [CabinetPortalKeysService, BitrixWebhookProbe],
})
export class CabinetApiModule {}

/**
 * Ручки кабинета для администратора April (`admin/cabinet/*`,
 * @Roles(SUPER_USER)), подключение Битрикс24, сотрудники и возможности
 * портала, путеводитель — подключается ТОЛЬКО в apps/admin.
 */
@Module({
    imports: [
        CabinetModule,
        MailModule,
        MarketplaceCoreModule,
        HttpModule,
        PBXModule,
        PortalAppSettingsModule,
        PortalStoreModule,
        PortalRegistrationModule,
        PortalEmployeesModule,
    ],
    controllers: [
        CabinetAdminController,
        CabinetBitrixAppAdminController,
        CabinetChecksAdminController,
        CabinetGuideAdminController,
        CabinetOrganizationAdminController,
        CabinetAuthModeAdminController,
        CabinetConnectionFlowAdminController,
        CabinetConnectionsAdminController,
        CabinetPeopleAdminController,
        CabinetFeaturesAdminController,
        PortalWebhookCheckAdminController,
    ],
    providers: [
        CabinetAuthModeService,
        CabinetConnectionFlowService,
        ConnectionFlowFactsReader,
        CabinetConnectionStartService,
        CabinetConnectionOwnerService,
        CabinetConnectionBoardService,
        CabinetPeopleReadService,
        CabinetPeopleListsService,
        CabinetPeopleAddService,
        CabinetPeopleUpdateService,
        CabinetPeopleLinksService,
        CabinetFeaturesService,
        PortalWebhookCheckService,
        BitrixWebhookProbe,
        CabinetGuideService,
        CabinetCorsProbe,
    ],
})
export class CabinetAdminModule {}

/**
 * Вебхук клиентского Telegram-бота + регистрация вебхука при старте —
 * подключается в apps/bot (каналы общения с пользователями).
 */
@Module({
    imports: [CabinetModule],
    controllers: [ClientTelegramWebhookController],
    providers: [ClientTelegramWebhookGuard, ClientTelegramWebhookRegistrar],
})
export class CabinetTelegramWebhookModule {}
