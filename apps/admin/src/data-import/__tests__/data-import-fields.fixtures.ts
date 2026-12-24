import {
    IMPORT_FIELD_ENTITY,
    ImportFieldMapOverride,
    LiveCompanyFields,
} from '@lib/data-import';
import type { DataImportFieldMapStore } from '../services/data-import-field-map.store';
import type {
    DataImportPortalFields,
    DataImportPortalFieldsReader,
} from '../services/data-import-portal-fields.reader';
import { DataImportFieldsReportService } from '../services/data-import-fields-report.service';

export const DOMAIN = 'garantservisvoronezh.bitrix24.ru';

export const stringField = (formLabel: string) => ({
    type: 'string',
    isMultiple: false,
    formLabel,
});

/** Поля одной сущности: живые из Битрикса и «код → UF-имя» модели. */
interface EntityFieldsFixture {
    live?: LiveCompanyFields;
    model?: Record<string, string>;
}

/** Первые два аргумента — поля компании, третий — поля контакта. */
export const portalFields = (
    live: LiveCompanyFields,
    model: Record<string, string> = {},
    contact: EntityFieldsFixture = {},
): DataImportPortalFields => ({
    live: { company: live, contact: contact.live ?? {} },
    modelFieldName: (entity, code) =>
        (entity === IMPORT_FIELD_ENTITY.contact
            ? contact.model?.[code]
            : model[code]) ?? null,
});

/** Моки хранилища карты и чтения портала + настоящий сервис отчёта. */
export function reportHarness(override: ImportFieldMapOverride = {}) {
    const store = {
        read: jest.fn().mockResolvedValue({ override, warnings: [] }),
        setMapping: jest.fn(),
    };
    const reader = { read: jest.fn() };
    const report = new DataImportFieldsReportService(
        store as unknown as DataImportFieldMapStore,
        reader as unknown as DataImportPortalFieldsReader,
    );
    return { store, reader, report };
}
