import { createEnumObject } from '../../pbx-field-type.util';

/**
 * Поля компании и контакта для импорта базы клиентов («Загрузка данных» kpi-sales,
 * план ai/tasks/kpi-sales-data-import-plan.md, решения владельца 11.12.2026).
 *
 * Отдельный реестр, а не PBX_SALES_EVENT_FIELDS: общий реестр ставит
 * установщик по всем порталам, а эти поля ставятся только по «да»
 * владельца (этап 0). Форма записей — та же, что у event-полей, чтобы
 * установщик мог взять их без переделки.
 *
 * `contact` — суффикс UF-имени на контакте (24.12.2026): у человека свой
 * конкурент и своя сумма. Нет ключа — поле только у компании.
 *
 * Код — компайл-тайм идентификатор; реальное UF-имя — только через
 * PortalModel (поле установлено) или переопределение портала в настройке
 * kpi-sales `data_import_field_map` (поле клиента уже есть).
 */
export const PBX_SALES_IMPORT_FIELDS = [
    {
        name: 'Регион',
        appType: 'import',
        type: 'string',
        items: [],
        code: 'op_import_region',
        lead: '',
        company: 'OP_IMPORT_REGION',
        deal: '',
        smart: '',
        task: '',
        app: 'calling',
        order: 1001,
        is_rewrite: '',
        isNeedUpdate: true,
        isMultiple: false,
    },
    {
        name: 'Название списка',
        appType: 'import',
        type: 'string',
        items: [],
        code: 'op_import_list_name',
        lead: '',
        company: 'OP_IMPORT_LIST_NAME',
        deal: '',
        smart: '',
        task: '',
        app: 'calling',
        order: 1002,
        is_rewrite: '',
        isNeedUpdate: true,
        isMultiple: false,
    },
    {
        name: 'Сегмент клиента',
        appType: 'import',
        type: 'string',
        items: [],
        code: 'op_import_segment',
        lead: '',
        company: 'OP_IMPORT_SEGMENT',
        deal: '',
        smart: '',
        task: '',
        app: 'calling',
        order: 1003,
        is_rewrite: '',
        isNeedUpdate: true,
        isMultiple: false,
    },
    {
        // Сколько клиент платит сейчас: деньги «сумма|валюта».
        name: 'Сколько платит',
        appType: 'import',
        type: 'money',
        items: [],
        code: 'op_import_amount',
        lead: '',
        company: 'OP_IMPORT_AMOUNT',
        contact: 'OP_IMPORT_AMOUNT',
        deal: '',
        smart: '',
        task: '',
        app: 'calling',
        order: 1004,
        is_rewrite: '',
        isNeedUpdate: true,
        isMultiple: false,
    },
    {
        name: 'Комплект конкурента',
        appType: 'import',
        type: 'string',
        items: [],
        code: 'op_import_concurent_kit',
        lead: '',
        company: 'OP_IMPORT_CONCURENT_KIT',
        contact: 'OP_IMPORT_CONCURENT_KIT',
        deal: '',
        smart: '',
        task: '',
        app: 'calling',
        order: 1005,
        is_rewrite: '',
        isNeedUpdate: true,
        isMultiple: false,
    },
    {
        // Исходный текст клиента — всегда, даже когда бренд распознан.
        name: 'Конкурент (из базы)',
        appType: 'import',
        type: 'string',
        items: [],
        code: 'op_import_concurent_raw',
        lead: '',
        company: 'OP_IMPORT_CONCURENT_RAW',
        contact: 'OP_IMPORT_CONCURENT_RAW',
        deal: '',
        smart: '',
        task: '',
        app: 'calling',
        order: 1006,
        is_rewrite: '',
        isNeedUpdate: true,
        isMultiple: false,
    },
] as const;

export type PbxSalesImportField = (typeof PBX_SALES_IMPORT_FIELDS)[number];
export type PbxSalesImportFieldCode = PbxSalesImportField['code'];
export type PbxSalesImportFieldType = PbxSalesImportField['type'];

export const PBX_SALES_IMPORT_FIELD_CODES = Object.freeze(
    createEnumObject(
        PBX_SALES_IMPORT_FIELDS.map(
            field => field.code,
        ) as readonly PbxSalesImportFieldCode[],
    ),
);

export const PBX_SALES_IMPORT_FIELD_TYPES = Object.freeze(
    createEnumObject(
        PBX_SALES_IMPORT_FIELDS.map(
            field => field.type,
        ) as readonly PbxSalesImportFieldType[],
    ),
);
