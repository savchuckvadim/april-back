import { Injectable } from '@nestjs/common';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { VendorSettingsService } from '@lib/portal-lib/store/vendor-settings/vendor-settings.service';
import { widgetChanges } from './widget-changes';
import type { WidgetPatch, WidgetView } from './widget.types';
import { WidgetsViewService } from './widgets-view.service';

/**
 * Правка виджета в админке: проверяет все присланные поля и только потом
 * пишет их в настройки вендора. На порталах новые места и название
 * появляются после «Обновить» или «Переустановить виджеты».
 */
@Injectable()
export class WidgetSaveService {
    constructor(
        private readonly views: WidgetsViewService,
        private readonly settings: VendorSettingsService,
    ) {}

    /**
     * @throws NotFoundException — виджета с таким кодом нет
     * @throws UserInputException — хотя бы одно поле не подошло; не
     *   сохранено ничего
     */
    async save(
        code: string,
        patch: WidgetPatch,
        updatedBy: string | null,
    ): Promise<WidgetView> {
        const widget = await this.views.one(code);
        const { changes, problems } = widgetChanges(widget, patch);
        if (problems.length) throw new UserInputException(problems.join('; '));
        for (const { key, value } of changes) {
            await this.settings.save(key, value, updatedBy);
        }
        return this.views.one(code);
    }
}
