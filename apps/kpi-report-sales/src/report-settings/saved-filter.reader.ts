import { Injectable, Logger } from '@nestjs/common';
import { PortalViewReader } from '../portal-view/portal-view.reader';
import type { ReportFilterGetResponseDto } from './dto/report-filter.dto';
import {
    NO_PORTAL_COLUMNS,
    withPortalColumns,
    type PortalColumns,
} from './lib/portal-columns.util';
import { ReportSettingsService } from './report-settings.service';

/**
 * Фильтр, с которым открывается отчёт: сохранённый сотрудником плюс колонки
 * портала по умолчанию — для тех, кто колонки не выбирал. Правило одно на
 * бэке: фронту не нужно ждать «Настройки отчёта», чтобы показать таблицу.
 */
@Injectable()
export class SavedFilterReader {
    private readonly logger = new Logger(SavedFilterReader.name);

    constructor(
        private readonly settings: ReportSettingsService,
        private readonly portalView: PortalViewReader,
    ) {}

    async read(
        domain: string,
        userId: number,
    ): Promise<ReportFilterGetResponseDto> {
        const [filter, portal] = await Promise.all([
            this.settings.getFilter(domain, userId),
            this.columnsOf(domain),
        ]);
        return {
            filter: filter && withPortalColumns(filter, portal),
            defaultActions: [...portal.codes],
        };
    }

    /**
     * Колонки портала. Сбой чтения настроек фильтр не роняет: период и
     * сотрудники важнее, колонки останутся личными.
     */
    private async columnsOf(domain: string): Promise<PortalColumns> {
        try {
            const view = await this.portalView.read(domain);
            return {
                codes: view.defaultColumns,
                forAllAt: view.columnsForAllAt,
            };
        } catch (error) {
            this.logger.warn(
                `Колонки портала ${domain} по умолчанию не прочитаны: ${(error as Error).message}`,
            );
            return NO_PORTAL_COLUMNS;
        }
    }
}
