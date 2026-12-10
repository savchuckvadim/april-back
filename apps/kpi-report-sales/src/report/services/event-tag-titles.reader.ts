import { Injectable, Logger } from '@nestjs/common';
import {
    EnumPortalAppCode,
    eventTagTitles,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import type { ReportTagTitles } from '../lib/report-view-options';

/**
 * Названия признаков события портала — из каталога признаков настроек
 * «Звонков» (`eventTags` / `event_tags`): заголовки подколонок
 * «в т. ч. <признак>» и выбор признака в «Настройках отчёта». Каталог не
 * читается — только автоматические признаки, остальные показываются
 * кодами: сбой чтения названий не роняет отчёт. Без bitrix-состояния.
 */
@Injectable()
export class EventTagTitlesReader {
    private readonly logger = new Logger(EventTagTitlesReader.name);

    constructor(private readonly appSettings: PortalAppSettingsService) {}

    async read(domain: string): Promise<ReportTagTitles> {
        try {
            const values = await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.eventSales,
            );
            return eventTagTitles(values.eventTags);
        } catch (error) {
            this.logger.warn(
                `[${domain}] каталог признаков не прочитан: ${(error as Error).message}`,
            );
            return eventTagTitles(null);
        }
    }
}
