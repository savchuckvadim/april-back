import type { Field, FieldType } from '@lib/pbx-user-fields';
import { PBX_SALES_EVENT_FIELDS } from '@lib/portal-lib/pbx-domain/field/type/sales/event/pbx-sales-event-field.type';
import { PBX_SALES_IMPORT_FIELDS } from '@lib/portal-lib/pbx-domain/field/type/sales/import/pbx-sales-import-field.type';
import { PBX_SALES_KONSTRUCTOR_FIELDS } from '@lib/portal-lib/pbx-domain/field/type/sales/konstructor/pbx-sales-konstructor-field.type';
import {
    IMPORT_FIELD_ENTITY,
    IMPORT_FIELD_TARGET_DEFAULT_CODE,
    IMPORT_FIELD_TARGET_ENTITY,
    IMPORT_FIELD_TARGET_KIND,
    ImportFieldEntity,
    ImportFieldKind,
    ImportFieldTarget,
} from '../write/import-field-target.const';
import { IMPORT_FIELD_KIND_BITRIX } from './company-live-field';

/** Вариант нашего поля-списка. */
export interface ImportOwnFieldItem {
    code: string;
    name: string;
}

/**
 * Наше поле компании или контакта для колонки импорта: что ставить на
 * портал, если у клиента своего поля нет. Тип и множественность — из вида значения колонки
 * (их же проверяет preflight), остальное — из реестров portal-lib.
 */
export interface ImportOwnField {
    target: ImportFieldTarget;
    /** На какую сущность ставится поле. */
    entity: ImportFieldEntity;
    /** Код канона: по нему поле ищется в модели портала. */
    code: string;
    name: string;
    appType: string;
    kind: ImportFieldKind;
    type: Extract<FieldType, 'string' | 'money' | 'enumeration'>;
    multiple: boolean;
    order: number;
    /** UF-имя на портале после установки: UF_CRM_ + суффикс сущности. */
    fieldName: string;
    items: ImportOwnFieldItem[];
}

/** Общая форма записей реестров полей (event / import / konstructor). */
interface RegistryField {
    code: string;
    name: string;
    appType: string;
    /** Суффикс UF-имени компании; у старых полей — число. */
    company: string | number;
    /** Суффикс UF-имени контакта; ключа нет — поле не для контакта. */
    contact?: string | number;
    order: number;
    items?: readonly { code: string; name?: unknown }[];
}

const REGISTRY: readonly RegistryField[] = [
    ...PBX_SALES_IMPORT_FIELDS,
    ...PBX_SALES_EVENT_FIELDS,
    ...PBX_SALES_KONSTRUCTOR_FIELDS,
];

const OWN_FIELD_TYPE: Readonly<
    Record<ImportFieldKind, ImportOwnField['type']>
> = {
    string: 'string',
    stringMultiple: 'string',
    money: 'money',
    enumeration: 'enumeration',
    enumerationMultiple: 'enumeration',
};

const FIELD_PREFIX = 'UF_CRM_';

/**
 * Наше поле колонки; null — своего поля нет (колонка работает только
 * через сопоставление с полем клиента) или в реестре нет записи для её
 * сущности.
 */
export function importTargetOwnField(
    target: ImportFieldTarget,
): ImportOwnField | null {
    const code = IMPORT_FIELD_TARGET_DEFAULT_CODE[target];
    const entry = code ? REGISTRY.find(field => field.code === code) : null;
    const entity = IMPORT_FIELD_TARGET_ENTITY[target];
    const suffix =
        entity === IMPORT_FIELD_ENTITY.contact
            ? entry?.contact
            : entry?.company;
    if (!entry || !suffix) return null;
    const kind = IMPORT_FIELD_TARGET_KIND[target];
    return {
        target,
        entity,
        code: entry.code,
        name: entry.name.trim(),
        appType: entry.appType,
        kind,
        type: OWN_FIELD_TYPE[kind],
        multiple: IMPORT_FIELD_KIND_BITRIX[kind].multiple,
        order: entry.order,
        fieldName: `${FIELD_PREFIX}${String(suffix)}`,
        items: (entry.items ?? []).flatMap(item =>
            typeof item.name === 'string'
                ? [{ code: item.code, name: item.name }]
                : [],
        ),
    };
}

/**
 * Наше поле → описание для установщика полей компании или контакта
 * (pbx-install, форма описания общая):
 * bxFieldName без префикса UF_CRM_ — его добавляет установщик; код
 * варианта списка идёт и в XML_ID, чтобы модель портала узнала варианты.
 */
export function importOwnFieldToInstallField(own: ImportOwnField): Field {
    return {
        name: own.name,
        appType: own.appType,
        type: own.type,
        code: own.code,
        bxFieldName: own.fieldName.slice(FIELD_PREFIX.length),
        order: own.order,
        isNeedUpdate: true,
        isMultiple: own.multiple,
        list: own.items.map((item, index) => ({
            VALUE: item.name,
            CODE: item.code,
            XML_ID: item.code,
            SORT: (index + 1) * 10,
            DEL: 'N',
        })),
    };
}
