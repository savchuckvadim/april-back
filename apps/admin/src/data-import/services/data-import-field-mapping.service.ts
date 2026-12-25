import { Injectable, Logger } from '@nestjs/common';
import {
    describeLiveFieldType,
    IMPORT_FIELD_TARGET_ENTITY,
    IMPORT_FIELD_TARGET_LABEL,
    ImportFieldReportRow,
    ImportFieldTarget,
    isTargetFieldCompatible,
    LivePortalFields,
    UF_COMPANY_FIELD_NAME,
} from '@lib/data-import';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { DATA_IMPORT_ENTITY_GENITIVE } from '../data-import-entity-label.const';
import { DataImportFieldMapStore } from './data-import-field-map.store';
import { DataImportFieldsReportService } from './data-import-fields-report.service';

/**
 * Сопоставление колонки импорта с существующим полем компании или контакта
 * портала (чьё — задаёт цель). Поле проверяется по живому порталу среди
 * полей именно этой сущности (есть ли, подходит ли тип) до записи в
 * настройку: одноимённое поле другой сущности импорту не поможет. null —
 * убрать сопоставление (импорт пишет в наше поле). В Битрикс только читает.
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
        live: LivePortalFields,
    ): void {
        const label = IMPORT_FIELD_TARGET_LABEL[target];
        const entity = IMPORT_FIELD_TARGET_ENTITY[target];
        const owner = DATA_IMPORT_ENTITY_GENITIVE[entity];
        if (!UF_COMPANY_FIELD_NAME.test(fieldName)) {
            throw new UserInputException(
                `«${fieldName}» не похоже на поле ${owner} (UF_CRM_…).`,
                { column: target },
            );
        }
        const field = live[entity][fieldName];
        if (!field) {
            throw new UserInputException(
                `Поля ${fieldName} нет среди полей ${owner} портала.`,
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
