/**
 * Публичный API библиотеки `@lib/cabinet` — кабинет клиента-портала:
 * учётки и доступы к порталам (владелец/участники), вход с сайта и
 * пароли по ссылкам, доступ из фрейма Битрикса, привязка Telegram.
 */
export { CabinetModule } from './cabinet.module';
export {
    CabinetApiModule,
    CabinetAdminModule,
    CabinetTelegramWebhookModule,
} from './cabinet-api.module';
export { CabinetMailTransportModule } from './infrastructure/cabinet-mail-transport.module';

// Доставка в Telegram — для продуктов (отчёт собственнику, карточки, алерты)
export { CabinetTelegramDeliveryService } from './telegram/cabinet-telegram-delivery.service';
export type { TelegramPerson } from './persistence/cabinet-telegram-binding.repository';

// Доступ — для ручек других модулей, которым нужен контекст кабинета
export { CabinetAccess, CabinetCtx } from './access/cabinet-access.decorator';
export {
    cabinetActorLabel,
    type CabinetContext,
} from './domain/cabinet-context';
// Порталы того, кто пришёл, — с ролью на каждом
export { CabinetPortalService } from './portals/cabinet-portal.service';
export {
    CABINET_ROLES,
    CABINET_ASSIGNABLE_ROLES,
    CABINET_ROLE_LABELS,
    CABINET_ACCESS_LEVELS,
    isCabinetMemberRole,
    type CabinetRole,
    type CabinetAssignableRole,
    type CabinetAccessLevel,
} from './domain/cabinet.constants';
