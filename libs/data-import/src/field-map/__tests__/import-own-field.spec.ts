import { PBX_SALES_EVENT_FIELDS } from '@lib/portal-lib/pbx-domain/field/type/sales/event/pbx-sales-event-field.type';
import { PBX_SALES_IMPORT_FIELDS } from '@lib/portal-lib/pbx-domain/field/type/sales/import/pbx-sales-import-field.type';
import { PBX_SALES_KONSTRUCTOR_FIELDS } from '@lib/portal-lib/pbx-domain/field/type/sales/konstructor/pbx-sales-konstructor-field.type';
import {
    IMPORT_FIELD_TARGET_DEFAULT_CODE,
    IMPORT_FIELD_TARGETS,
} from '../../write/import-field-target.const';
import {
    importOwnFieldToInstallField,
    importTargetOwnField,
} from '../import-own-field';

const registry: readonly {
    code: string;
    type: string;
    isMultiple: boolean;
}[] = [
    ...PBX_SALES_IMPORT_FIELDS,
    ...PBX_SALES_EVENT_FIELDS,
    ...PBX_SALES_KONSTRUCTOR_FIELDS,
];

describe('importTargetOwnField', () => {
    it('у каждой колонки с кодом по умолчанию есть наше поле компании или контакта', () => {
        for (const target of IMPORT_FIELD_TARGETS) {
            const own = importTargetOwnField(target);
            if (IMPORT_FIELD_TARGET_DEFAULT_CODE[target]) {
                expect(own).not.toBeNull();
                expect(own?.fieldName).toMatch(/^UF_CRM_[A-Z0-9_]+$/);
            } else {
                expect(own).toBeNull();
            }
        }
    });

    it('тип и множественность из вида колонки совпадают с реестром portal-lib', () => {
        for (const target of IMPORT_FIELD_TARGETS) {
            const own = importTargetOwnField(target);
            if (!own) continue;
            const entry = registry.find(field => field.code === own.code);
            expect({
                target,
                type: entry?.type,
                multiple: entry?.isMultiple,
            }).toEqual({ target, type: own.type, multiple: own.multiple });
        }
    });

    it('наши поля импорта: UF-имя из суффикса компании', () => {
        expect(importTargetOwnField('region')).toMatchObject({
            code: 'op_import_region',
            name: 'Регион',
            type: 'string',
            multiple: false,
            fieldName: 'UF_CRM_OP_IMPORT_REGION',
        });
        expect(importTargetOwnField('amount')).toMatchObject({
            type: 'money',
            fieldName: 'UF_CRM_OP_IMPORT_AMOUNT',
        });
        expect(importTargetOwnField('innPool')).toMatchObject({
            code: 'op_inn_pool',
            type: 'string',
            multiple: true,
        });
    });

    it('цели контакта — наше поле контакта с тем же кодом', () => {
        expect(importTargetOwnField('contactAmount')).toMatchObject({
            entity: 'contact',
            code: 'op_import_amount',
            fieldName: 'UF_CRM_OP_IMPORT_AMOUNT',
        });
    });

    it('«Конкуренты» — множественный список с вариантами из типизации', () => {
        const own = importTargetOwnField('competitors');
        expect(own).toMatchObject({
            code: 'concurents_multiple',
            type: 'enumeration',
            multiple: true,
            fieldName: 'UF_CRM_CONCURENTS_MULTIPLE',
        });
        expect(own?.items).toContainEqual({
            code: 'garant_other',
            name: 'Гарант (другой партнёр)',
        });
    });
});

describe('importOwnFieldToInstallField', () => {
    it('строковое поле: имя без префикса UF_CRM_, код канона, без списка', () => {
        const own = importTargetOwnField('competitorKit');
        expect(own).not.toBeNull();
        if (!own) return;
        expect(importOwnFieldToInstallField(own)).toEqual({
            name: 'Комплект конкурента',
            appType: 'import',
            type: 'string',
            code: 'op_import_concurent_kit',
            bxFieldName: 'OP_IMPORT_CONCURENT_KIT',
            order: 1005,
            isNeedUpdate: true,
            isMultiple: false,
            list: [],
        });
    });

    it('список: варианты с кодом в CODE и XML_ID, по порядку', () => {
        const own = importTargetOwnField('competitors');
        if (!own) throw new Error('нет нашего поля');
        const field = importOwnFieldToInstallField(own);
        expect(field.isMultiple).toBe(true);
        expect(field.list).toHaveLength(own.items.length);
        expect(field.list[0]).toEqual({
            VALUE: own.items[0].name,
            CODE: own.items[0].code,
            XML_ID: own.items[0].code,
            SORT: 10,
            DEL: 'N',
        });
    });
});
