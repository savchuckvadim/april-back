import { Injectable } from '@nestjs/common';
import {
    buildImportFieldReport,
    buildImportFieldReportRow,
    ImportFieldMapOverride,
    ImportFieldReportRow,
    ImportFieldTarget,
} from '@lib/data-import';
import { DataImportFieldMapStore } from './data-import-field-map.store';
import {
    DataImportPortalFields,
    DataImportPortalFieldsReader,
} from './data-import-portal-fields.reader';

/** Колонки импорта портала и замечания к настройке карты полей. */
export interface DataImportFieldsReport {
    domain: string;
    rows: ImportFieldReportRow[];
    /** Что в сохранённой карте полей не разобралось (импорт это пропускает). */
    warnings: string[];
}

/**
 * Состояние колонок импорта на портале: наше поле, сопоставление из
 * настройки, статус, подходящие поля портала. Логика статусов — в
 * @lib/data-import (её же видит preflight загрузки), здесь только сбор
 * данных портала и настройки.
 */
@Injectable()
export class DataImportFieldsReportService {
    constructor(
        private readonly store: DataImportFieldMapStore,
        private readonly reader: DataImportPortalFieldsReader,
    ) {}

    async report(
        domain: string,
        fresh = false,
    ): Promise<DataImportFieldsReport> {
        const { portal, override, warnings } = await this.context(
            domain,
            fresh,
        );
        return {
            domain,
            rows: buildImportFieldReport({ ...portal, override }),
            warnings,
        };
    }

    /** Поля портала и карта — для проверки одной колонки перед изменением. */
    async context(
        domain: string,
        fresh = false,
    ): Promise<{
        portal: DataImportPortalFields;
        override: ImportFieldMapOverride;
        warnings: string[];
    }> {
        const [map, portal] = await Promise.all([
            this.store.read(domain),
            this.reader.read(domain, fresh),
        ]);
        return { portal, override: map.override, warnings: map.warnings };
    }

    /** Строка колонки по уже прочитанным полям портала и карте. */
    row(
        target: ImportFieldTarget,
        portal: DataImportPortalFields,
        override: ImportFieldMapOverride,
    ): ImportFieldReportRow {
        return buildImportFieldReportRow(target, { ...portal, override });
    }
}
