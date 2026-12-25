/**
 * Манифест приложения «April» в apps/pbx: события жизненного цикла, умные
 * сценарии и РЕ-ЭКСПОРТ каталога виджетов.
 *
 * Каталог виджетов (виджет × места встройки × адрес фронта) живёт в
 * библиотеке @lib/marketplace-core (`DEFAULT_WIDGET_CATALOG` — умолчания из
 * кода): он нужен и библиотекам, а библиотека не зависит от приложения.
 * Название, места встройки и адрес фронта админ April меняет без выкладки —
 * админка → «Подключение» → «Виджеты приложения» (ключи
 * `MARKETPLACE_WIDGET_TITLE_/PLACES_/URL_<КОД>`; запасной путь — env с тем
 * же именем). Действующий каталог (умолчание ← настройки) отдаёт
 * WidgetCatalogService — им пользуются синхронизация привязок и роутер.
 *
 * В Битриксе зарегистрированы только СТАБИЛЬНЫЕ URL нашего роутера
 * (/api/bitrix-marketplace/placement/<code>) — он принимает POST/GET и
 * редиректит на адрес фронта: смена адреса не требует перерегистрации.
 * Факт на конкретном портале — в самом Битриксе (placement.get) и в
 * зеркале marketplace_install_components. Выравнивание факт→каталог делает
 * MarketplacePlacementSyncService (bind недостающих пар, unbind лишних) по
 * кнопке «Обновить виджеты»; новое название у уже стоящей привязки
 * Битрикс не меняет — для этого «Переустановить виджеты».
 *
 * ══════════ КАК ДОБАВИТЬ ВИДЖЕТ ══════════
 * 1. Код + название + часть — в реестр portal-lib `APP_WIDGETS`.
 * 2. Умолчания (места, название, адрес) — в `DEFAULT_WIDGET_CATALOG`
 *    (libs/marketplace-core/src/widgets/widget-catalog.defaults.ts).
 * 3. Ключи настроек — в libs/vendor-settings (vendor-settings.widgets.ts);
 *    тесты реестра и каталога проверят, что ничего не забыто.
 * 4. Страница по адресу фронта должна работать в iframe (контекст —
 *    query: domain, member_id, lang, status, placement_options).
 * 5. Деплой бэка, затем «Обновить виджеты» на порталах.
 * ═════════════════════════════════════════
 */

import {
    DEFAULT_WIDGET_CATALOG,
    DesiredBinding,
    desiredBindingsOf,
    MarketplaceProduct,
} from '@lib/marketplace-core';

export {
    type BxPlace,
    type DesiredBinding,
    findDefaultWidget as findWidgetByCode,
    isKnownWidgetCode,
    MARKETPLACE_WIDGET_CODES,
    MarketplaceComponentType,
    MarketplaceProduct,
    type MarketplaceWidgetCode,
    type WidgetCatalogItem as WidgetManifestItem,
} from '@lib/marketplace-core';

/** Каталог виджетов по умолчанию (без настроек из админки). */
export const MARKETPLACE_WIDGETS = DEFAULT_WIDGET_CATALOG;

/**
 * Целевые привязки выбранных виджетов по каталогу ПО УМОЛЧАНИЮ (без
 * настроек из админки). Действующие — WidgetCatalogService.
 */
export function getDesiredBindingsForWidgets(
    widgetCodes: readonly string[],
): DesiredBinding[] {
    return desiredBindingsOf(DEFAULT_WIDGET_CATALOG, widgetCodes);
}

/** События жизненного цикла, регистрируемые при установке через event.bind */
export const MARKETPLACE_LIFECYCLE_EVENTS = [
    'ONAPPUNINSTALL',
    'ONAPPUPDATE',
    'ONAPPPAYMENT',
] as const;
export type MarketplaceLifecycleEvent =
    (typeof MARKETPLACE_LIFECYCLE_EVENTS)[number];

export interface SmartScenarioManifestItem {
    product: MarketplaceProduct;
    /** Наш код сценария (component_code) */
    code: string;
    title: string;
}

/**
 * Умные сценарии продукта sales (цепочки роботов CRM, запуск вручную).
 *
 * Механизм установки — БЕЗ участия бэка: сценарии настраиваются ОДИН РАЗ
 * на портале вендора, экспортируются встроенным функционалом Битрикса,
 * архив прикладывается к карточке решения в кабинете; при установке
 * приложения Битрикс сам скачивает архив и добавляет сценарии на портал
 * клиента (apidocs: settings/app-installation/smart-scripts-installation).
 *
 * Здесь — только реестр для экрана прогресса: компоненты фиксируются
 * в marketplace_install_components со статусом skipped/bitrix_archive
 * («устанавливается Битриксом из архива, не бэком»).
 */
export const SALES_SMART_SCENARIOS: SmartScenarioManifestItem[] = [
    {
        product: MarketplaceProduct.SALES,
        code: 'cold-call',
        title: 'Сценарий: холодный обзвон',
    },
];
