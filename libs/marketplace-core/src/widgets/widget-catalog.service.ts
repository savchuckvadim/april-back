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

/** Поля виджета, которые админ меняет без выкладки. */
export const WIDGET_FIELDS = ['title', 'places', 'frontUrl'] as const;
export type WidgetField = (typeof WIDGET_FIELDS)[number];

/** Действующий виджет и поля, где сработала настройка, а не умолчание. */
interface AppliedWidget {
    widget: WidgetCatalogItem;
    /** false — действует умолчание из кода (не задано или не прошло проверку). */
    configured: Readonly<Record<WidgetField, boolean>>;
}

/** Виджет для страницы админки: что действует и что будет без админки. */
export interface WidgetCatalogState extends AppliedWidget {
    /** Станет действовать без значений из админки: окружение, иначе код. */
    fallback: WidgetCatalogItem;
}

export interface DesiredBindingsOptions {
    /** Прочитать настройки из базы, а не из кэша читателя. */
    fresh?: boolean;
}

/**
 * ДЕЙСТВУЮЩИЙ каталог виджетов: умолчание из кода
 * ({@link DEFAULT_WIDGET_CATALOG}) ← настройки вендора из админки
 * (название, места встройки, адрес фронта; запасной путь — env с тем же
 * именем). Значение, которое не прошло проверку настройки, и сбой чтения
 * настроек — умолчание из кода и предупреждение в лог: открытие виджета и
 * синхронизация привязок не должны падать из-за настроек.
 *
 * Читают: синхронизация привязок (места и названия), роутер открытий
 * (адрес фронта) и страница виджетов в админке. Настройки кэширует их
 * читатель (~минута); синхронизация привязок просит свежие.
 */
@Injectable()
export class WidgetCatalogService {
    private readonly logger = new Logger(WidgetCatalogService.name);

    private readonly settings: VendorSettingsReader;
    /** Только окружение — что действовало бы без значений из админки. */
    private readonly env: VendorSettingsReader;

    constructor(
        config: ConfigService,
        @Optional()
        @Inject(VENDOR_SETTINGS_READER)
        settings?: VendorSettingsReader,
    ) {
        this.env = envOnlyReader(key => config.get<string>(key));
        this.settings = settings ?? this.env;
    }

    /** Все виджеты с учётом настроек из админки. */
    async catalog(): Promise<WidgetCatalogItem[]> {
        const values = await this.readSettings(this.settings);
        return DEFAULT_WIDGET_CATALOG.map(
            item => this.applySettings(item, values).widget,
        );
    }

    /**
     * Все виджеты с тем, откуда взято каждое поле и что будет действовать,
     * если значения из админки убрать, — для страницы виджетов.
     */
    async states(): Promise<WidgetCatalogState[]> {
        const [values, envValues] = await Promise.all([
            this.readSettings(this.settings),
            this.readSettings(this.env),
        ]);
        return DEFAULT_WIDGET_CATALOG.map(item => ({
            ...this.applySettings(item, values),
            fallback: this.applySettings(item, envValues).widget,
        }));
    }

    /** Виджет по коду с учётом настроек; неизвестный код — undefined. */
    async find(code: string): Promise<WidgetCatalogItem | undefined> {
        return (await this.catalog()).find(item => item.code === code);
    }

    /**
     * Целевые пары «виджет × место» для выбранных виджетов портала
     * (настройка `app_widgets`); неизвестные коды игнорируются. `fresh` —
     * по настройкам из базы: админ только что сменил места и сразу
     * обновляет виджеты портала, а сохраняет их другой процесс.
     */
    async desiredBindingsForWidgets(
        widgetCodes: readonly string[],
        { fresh = false }: DesiredBindingsOptions = {},
    ): Promise<DesiredBinding[]> {
        if (fresh) this.settings.refresh?.();
        return desiredBindingsOf(await this.catalog(), widgetCodes);
    }

    private async readSettings(
        reader: VendorSettingsReader,
    ): Promise<SettingValues> {
        const keys = DEFAULT_WIDGET_CATALOG.flatMap(item => [
            widgetTitleSettingKey(item.code),
            widgetPlacesSettingKey(item.code),
            widgetUrlSettingKey(item.code),
        ]);
        try {
            return await reader.getMany(keys);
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
    ): AppliedWidget {
        const title = this.validValue(widgetTitleSettingKey(item.code), values);
        const places = this.validValue(
            widgetPlacesSettingKey(item.code),
            values,
        );
        const frontUrl = this.validValue(
            widgetUrlSettingKey(item.code),
            values,
        );
        const parsed = places ? parseWidgetPlaces(places) : null;
        const validPlaces = parsed?.ok ? parsed.places : null;
        return {
            widget: {
                ...item,
                title: title ?? item.title,
                places: validPlaces ?? item.places,
                frontUrl: frontUrl ?? item.frontUrl,
            },
            configured: {
                title: title !== null,
                places: validPlaces !== null,
                frontUrl: frontUrl !== null,
            },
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
