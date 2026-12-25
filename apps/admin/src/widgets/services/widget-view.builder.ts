import {
    WIDGET_FIELDS,
    type WidgetCatalogState,
    type WidgetField,
} from '@lib/marketplace-core';
import type { VendorSettingView } from '@lib/portal-lib/store/vendor-settings/vendor-settings.service';
import { widgetSettingKey } from './widget-setting-key';
import type { WidgetValueSource, WidgetView } from './widget.types';

/**
 * Виджеты для страницы админки: что действует — из каталога, откуда и кто
 * менял — из настроек вендора. Порядок — как в каталоге.
 */
export function widgetViews(
    states: readonly WidgetCatalogState[],
    settings: readonly VendorSettingView[],
): WidgetView[] {
    const byKey = new Map(settings.map(setting => [setting.key, setting]));
    const standing = states.flatMap(state => state.widget.places);
    return states.map(state =>
        widgetView(state, standing, field =>
            byKey.get(widgetSettingKey(field, state.widget.code)),
        ),
    );
}

function widgetView(
    { widget, fallback, configured }: WidgetCatalogState,
    standing: readonly string[],
    settingOf: (field: WidgetField) => VendorSettingView | undefined,
): WidgetView {
    // Задано, но не прошло проверку — каталог взял умолчание, так и покажем.
    const sourceOf = (field: WidgetField): WidgetValueSource => {
        if (!configured[field]) return 'default';
        return settingOf(field)?.source === 'admin' ? 'admin' : 'env';
    };
    return {
        code: widget.code,
        product: widget.product,
        description: widget.description ?? null,
        title: {
            value: widget.title,
            defaultValue: fallback.title,
            source: sourceOf('title'),
        },
        frontUrl: {
            value: widget.frontUrl,
            defaultValue: fallback.frontUrl,
            source: sourceOf('frontUrl'),
        },
        places: {
            value: [...widget.places],
            defaultValue: [...fallback.places],
            source: sourceOf('places'),
        },
        recommendedPlaces: [...new Set([...fallback.places, ...standing])],
        ...lastChange(WIDGET_FIELDS.map(settingOf)),
    };
}

/** Последняя правка в админке среди полей виджета; не правили — null. */
function lastChange(
    settings: readonly (VendorSettingView | undefined)[],
): Pick<WidgetView, 'updatedAt' | 'updatedBy'> {
    let last: { updatedAt: Date; updatedBy: string | null } | null = null;
    for (const setting of settings) {
        if (!setting?.updatedAt) continue;
        if (!last || setting.updatedAt > last.updatedAt) {
            last = {
                updatedAt: setting.updatedAt,
                updatedBy: setting.updatedBy,
            };
        }
    }
    return last ?? { updatedAt: null, updatedBy: null };
}
