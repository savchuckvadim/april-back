import type { ConfigService } from '@nestjs/config';
import { WidgetCatalogService } from '@lib/marketplace-core';
import { memoryVendorSettings } from '@lib/portal-lib/store/vendor-settings/__tests__/memory-vendor-settings.fixture';
import { WidgetSaveService } from '../services/widget-save.service';
import { WidgetsViewService } from '../services/widgets-view.service';

/**
 * Сервисы страницы виджетов поверх настоящих каталога и настроек вендора;
 * вместо базы — память, окружение сервера — `env`.
 */
export const widgetsWorld = (env: Record<string, string> = {}) => {
    const { service: settings, repository } = memoryVendorSettings(env);
    const catalog = new WidgetCatalogService(
        { get: (key: string) => env[key] } as unknown as ConfigService,
        settings,
    );
    const views = new WidgetsViewService(catalog, settings);
    return {
        settings,
        repository,
        views,
        saver: new WidgetSaveService(views, settings),
        /** Что лежит в админке: ключ → значение. */
        stored: (): Record<string, string | null> =>
            Object.fromEntries(
                [...repository.rows.values()].map(row => [row.key, row.value]),
            ),
    };
};
