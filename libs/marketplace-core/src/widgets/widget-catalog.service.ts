import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
    envOnlyReader,
    isVendorSettingKey,
    parseWidgetPlaces,
    VENDOR_SETTINGS_READER,
    VendorSettingsReader,
    vendorSettingOf,
    widgetPlacesSettingKey,
    widgetTitleSettingKey,
    widgetUrlSettingKey,
} from '@lib/vendor-settings';
import {
    DEFAULT_WIDGET_CATALOG,
    DesiredBinding,
    desiredBindingsOf,
    WidgetCatalogItem,
} from './widget-catalog.defaults';

type SettingValues = Readonly<Record<string, string | null>>;

/**
 * ДЕЙСТВУЮЩИЙ каталог виджетов: умолчание из кода
 * ({@link DEFAULT_WIDGET_CATALOG}) ← настройки вендора из админки
 * (название, места встройки, адрес фронта; запасной путь — env с тем же
 * именем). Значение, которое не прошло проверку настройки, и сбой чтения
 * настроек — умолчание из кода и предупреждение в лог: открытие виджета и
 * синхронизация привязок не должны падать из-за настроек.
 *
 * Читают: синхронизация привязок (места и названия) и роутер открытий
 * (адрес фронта). Настройки кэширует их читатель (~минута).
 */
@Injectable()
export class WidgetCatalogService {
    private readonly logger = new Logger(WidgetCatalogService.name);

    private readonly settings: VendorSettingsReader;

    constructor(
        config: ConfigService,
        @Optional()
        @Inject(VENDOR_SETTINGS_READER)
        settings?: VendorSettingsReader,
    ) {
        this.settings =
            settings ?? envOnlyReader(key => config.get<string>(key));
    }

    /** Все виджеты с учётом настроек из админки. */
    async catalog(): Promise<WidgetCatalogItem[]> {
        const values = await this.readSettings();
        return DEFAULT_WIDGET_CATALOG.map(item =>
            this.applySettings(item, values),
        );
    }

    /** Виджет по коду с учётом настроек; неизвестный код — undefined. */
    async find(code: string): Promise<WidgetCatalogItem | undefined> {
        return (await this.catalog()).find(item => item.code === code);
    }

    /**
     * Целевые пары «виджет × место» для выбранных виджетов портала
     * (настройка `app_widgets`); неизвестные коды игнорируются.
     */
    async desiredBindingsForWidgets(
        widgetCodes: readonly string[],
    ): Promise<DesiredBinding[]> {
        return desiredBindingsOf(await this.catalog(), widgetCodes);
    }

    private async readSettings(): Promise<SettingValues> {
        const keys = DEFAULT_WIDGET_CATALOG.flatMap(item => [
            widgetTitleSettingKey(item.code),
            widgetPlacesSettingKey(item.code),
            widgetUrlSettingKey(item.code),
        ]);
        try {
            return await this.settings.getMany(keys);
        } catch (error) {
            this.logger.warn(
                `Настройки виджетов не прочитаны — каталог по умолчанию: ${
                    error instanceof Error ? error.message : String(error)
                }`,
            );
            return {};
        }
    }

    private applySettings(
        item: WidgetCatalogItem,
        values: SettingValues,
    ): WidgetCatalogItem {
        const title = this.validValue(widgetTitleSettingKey(item.code), values);
        const places = this.validValue(
            widgetPlacesSettingKey(item.code),
            values,
        );
        const frontUrl = this.validValue(
            widgetUrlSettingKey(item.code),
            values,
        );
        const parsedPlaces = places ? parseWidgetPlaces(places) : null;
        return {
            ...item,
            title: title ?? item.title,
            places: parsedPlaces?.ok ? parsedPlaces.places : item.places,
            frontUrl: frontUrl ?? item.frontUrl,
        };
    }

    /**
     * Значение настройки, если оно задано и проходит ту же проверку, что
     * при сохранении в админке; иначе null (действует умолчание).
     */
    private validValue(key: string, values: SettingValues): string | null {
        const raw = (values[key] ?? '').trim();
        if (!raw) return null;
        const problem = isVendorSettingKey(key)
            ? (vendorSettingOf(key).validate?.(raw) ?? null)
            : null;
        if (problem) {
            this.logger.warn(
                `Настройка ${key} не подходит (${problem}) — значение по умолчанию`,
            );
            return null;
        }
        return raw;
    }
}
