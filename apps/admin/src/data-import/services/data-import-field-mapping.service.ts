import { Injectable, Logger } from '@nestjs/common';
import {
    describeLiveFieldType,
    IMPORT_FIELD_TARGET_LABEL,
    ImportFieldReportRow,
    ImportFieldTarget,
    isTargetFieldCompatible,
    LiveCompanyFields,
    UF_COMPANY_FIELD_NAME,
} from '@lib/data-import';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { DataImportFieldMapStore } from './data-import-field-map.store';
import { DataImportFieldsReportService } from './data-import-fields-report.service';

/**
 * Сопоставление колонки импорта с существующим полем компании портала.
 * Поле проверяется по живому порталу (есть ли, подходит ли тип) до записи
 * в настройку; null — убрать сопоставление (импорт пишет в наше поле).
 * В Битрикс только читает.
 */
@Injectable()
export class DataImportFieldMappingService {
    private readonly logger = new Logger(DataImportFieldMappingService.name);

    constructor(
        private readonly store: DataImportFieldMapStore,
        private readonly report: DataImportFieldsReportService,
    ) {}

    async save(
        domain: string,
        target: ImportFieldTarget,
        rawFieldName: string | null,
    ): Promise<ImportFieldReportRow> {
        const fieldName = rawFieldName?.trim().toUpperCase() || null;
        const { portal } = await this.report.context(domain);
        if (fieldName) this.assertUsable(target, fieldName, portal.live);
        const override = await this.store.setMapping(domain, target, fieldName);
        this.logger.log(
            `${domain}: колонка ${target} → ${fieldName ?? 'наше поле'}`,
        );
        return this.report.row(target, portal, override);
    }

    private assertUsable(
        target: ImportFieldTarget,
        fieldName: string,
        live: LiveCompanyFields,
    ): void {
        const label = IMPORT_FIELD_TARGET_LABEL[target];
        if (!UF_COMPANY_FIELD_NAME.test(fieldName)) {
            throw new UserInputException(
                `«${fieldName}» не похоже на поле компании (UF_CRM_…).`,
                { column: target },
            );
        }
        const field = live[fieldName];
        if (!field) {
            throw new UserInputException(
                `Поля ${fieldName} нет среди полей компании портала.`,
                { column: target },
            );
        }
        if (!isTargetFieldCompatible(target, field)) {
            throw new UserInputException(
                `Поле ${fieldName} другого типа (${describeLiveFieldType(field)}) — колонке «${label}» оно не подходит.`,
                { column: target },
            );
        }
    }
}
