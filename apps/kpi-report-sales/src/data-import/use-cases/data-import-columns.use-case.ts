import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
    buildImportColumnReport,
    buildImportFieldReport,
    fetchPortalLiveFields,
    ImportFieldReportRow,
    portalModelFieldName,
} from '@lib/data-import';
import { PBXService } from '@lib/pbx';
import { DataImportColumnsResponseDto } from '../dto/data-import-columns.dto';
import { DataImportSettingsResolver } from '../services/data-import-settings.resolver';
import { DataImportSessionStore } from '../session/data-import-session.store';
import { DATA_IMPORT_PREVIEW_UNAVAILABLE } from './data-import-saved-preview.use-case';
import { DataImportStatusUseCase } from './data-import-status.use-case';

/**
 * Колонки файла напротив того, куда они запишутся в Битриксе: из
 * сохранённого предпросмотра (заголовки, распознавание, заполненность) и
 * живых полей компании и контакта портала по общей карте полей (@lib/data-import —
 * та же логика, что в настройках портала и в проверке перед записью).
 * В Битрикс только читает (crm.company.fields и crm.contact.fields); портал
 * не ответил — поля портала «не проверены», ответ всё равно есть.
 *
 * bitrix берётся из pbx.init внутри вызова и в this не хранится —
 * @Injectable безопасен.
 */
@Injectable()
export class DataImportColumnsUseCase {
    private readonly logger = new Logger(DataImportColumnsUseCase.name);

    constructor(
        private readonly store: DataImportSessionStore,
        private readonly status: DataImportStatusUseCase,
        private readonly pbx: PBXService,
        private readonly settings: DataImportSettingsResolver,
    ) {}

    async execute(
        domain: string,
        importId: string,
    ): Promise<DataImportColumnsResponseDto> {
        await this.status.requireSession(domain, importId);
        const preview = await this.store.getPreview(domain, importId);
        if (!preview)
            throw new NotFoundException(DATA_IMPORT_PREVIEW_UNAVAILABLE);
        const fields = await this.portalFields(domain);
        return {
            portalChecked: fields !== null,
            columns: buildImportColumnReport({
                columns: preview.columns,
                fields,
            }),
        };
    }

    /** Отчёт карты полей портала; портал не ответил — null. */
    private async portalFields(
        domain: string,
    ): Promise<ImportFieldReportRow[] | null> {
        try {
            const [{ bitrix, PortalModel }, map] = await Promise.all([
                this.pbx.init(domain),
                this.settings.fieldMapOverride(domain),
            ]);
            return buildImportFieldReport({
                override: map.override,
                live: await fetchPortalLiveFields(bitrix),
                modelFieldName: portalModelFieldName(PortalModel),
            });
        } catch (error) {
            this.logger.warn(
                `${domain}: поля портала для колонок не прочитаны: ${(error as Error).message}`,
            );
            return null;
        }
    }
}
