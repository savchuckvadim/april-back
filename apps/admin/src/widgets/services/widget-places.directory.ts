import { LOCAL_APP_SCOPES } from '@lib/marketplace-core';
import { KNOWN_WIDGET_PLACES } from '@lib/vendor-settings';
import type { WidgetPlaceView } from './widget.types';

/** Права, которые есть у локального приложения April. */
const APP_SCOPES: ReadonlySet<string> = new Set(LOCAL_APP_SCOPES);

/**
 * Справочник мест для выбора в админке. Если месту нужно право, которого у
 * приложения April нет, Битрикс24 виджет туда не поставит — страница об этом
 * предупреждает.
 */
export const WIDGET_PLACES_DIRECTORY: readonly WidgetPlaceView[] =
    KNOWN_WIDGET_PLACES.map(({ code, name, section, scope }) => ({
        code,
        name,
        section,
        missingScope: scope !== null && !APP_SCOPES.has(scope) ? scope : null,
    }));
