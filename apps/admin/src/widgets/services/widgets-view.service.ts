import { Injectable, NotFoundException } from '@nestjs/common';
import { WidgetCatalogService } from '@lib/marketplace-core';
import { VendorSettingsService } from '@lib/portal-lib/store/vendor-settings/vendor-settings.service';
import {
    WIDGET_PLACE_SECTIONS,
    WIDGET_SETTING_KEYS,
} from '@lib/vendor-settings';
import { WIDGET_PLACES_DIRECTORY } from './widget-places.directory';
import { widgetViews } from './widget-view.builder';
import type { WidgetCatalogView, WidgetView } from './widget.types';

/**
 * Виджеты приложения April для админки: действующие значения, откуда они и
 * кто их менял. Действующее решает {@link WidgetCatalogService} — тот же
 * каталог, по которому виджеты ставятся на порталы и открываются.
 */
@Injectable()
export class WidgetsViewService {
    constructor(
        private readonly widgets: WidgetCatalogService,
        private readonly settings: VendorSettingsService,
    ) {}

    /** Страница целиком: виджеты и справочник мест. */
    async catalog(): Promise<WidgetCatalogView> {
        return {
            widgets: await this.list(),
            placeSections: WIDGET_PLACE_SECTIONS,
            places: WIDGET_PLACES_DIRECTORY,
        };
    }

    /** @throws NotFoundException — виджета с таким кодом нет */
    async one(code: string): Promise<WidgetView> {
        const widget = (await this.list()).find(item => item.code === code);
        if (!widget) throw new NotFoundException(`Виджета «${code}» нет`);
        return widget;
    }

    private async list(): Promise<WidgetView[]> {
        const [states, settings] = await Promise.all([
            this.widgets.states(),
            this.settings.views(WIDGET_SETTING_KEYS),
        ]);
        return widgetViews(states, settings);
    }
}
