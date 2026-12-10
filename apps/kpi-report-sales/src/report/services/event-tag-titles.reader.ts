import { Injectable, Logger } from '@nestjs/common';
import {
    EnumPortalAppCode,
    EVENT_TAGS_SETTING_CODE,
    parseEventTagTitles,
    PORTAL_APP_SETTINGS_SCHEMA,
    PortalAppSettingsService,
    type PortalAppSettingDescriptor,
} from '@lib/portal-lib/store/app-settings';
import type { ReportTagTitles } from '../lib/report-view-options';

/** Ключ схемы event-sales с каталогом признаков (по его коду); нет — undefined. */
const eventTagsSchemaKey = (): string | undefined => {
    const schema = PORTAL_APP_SETTINGS_SCHEMA[
        EnumPortalAppCode.eventSales
    ] as Record<string, PortalAppSettingDescriptor>;
    return Object.keys(schema).find(
        key => schema[key].code === EVENT_TAGS_SETTING_CODE,
    );
};

/**
 * Названия признаков события портала — из каталога признаков настроек
 * «Звонков» (`event_tags`, ключ ищется в схеме по коду): заголовки
 * подколонок «в т. ч. <признак>» и выбор признака в «Настройках отчёта».
 * Каталога ещё нет в схеме или он не читается — встроенные названия
 * (автоматические признаки), остальные признаки показываются кодами: сбой
 * чтения названий не роняет отчёт. Без bitrix-состояния.
 */
@Injectable()
export class EventTagTitlesReader {
    private readonly logger = new Logger(EventTagTitlesReader.name);

    constructor(private readonly appSettings: PortalAppSettingsService) {}

    async read(domain: string): Promise<ReportTagTitles> {
        const key = eventTagsSchemaKey();
        if (key === undefined) return parseEventTagTitles('');
        try {
            const values = (await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.eventSales,
            )) as Record<string, unknown>;
            return parseEventTagTitles(values[key]);
        } catch (error) {
            this.logger.warn(
                `[${domain}] каталог признаков не прочитан: ${(error as Error).message}`,
            );
            return parseEventTagTitles('');
        }
    }
}
