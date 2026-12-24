import {
    IMPORT_FIELD_ENTITY,
    IMPORT_FIELD_TARGET_KIND,
    ImportFieldEntity,
    ImportFieldKind,
    ImportFieldTarget,
} from '../write/import-field-target.const';

/** Поле портала из ответа crm.company.fields / crm.contact.fields (форма одна). */
export interface LiveCompanyField {
    type?: string;
    isMultiple?: boolean;
    title?: string;
    formLabel?: string;
    listLabel?: string;
    filterLabel?: string;
    items?: { ID?: string | number; VALUE?: string }[];
}

/** Поля одной сущности портала: UF-имя → описание. */
export type LiveCompanyFields = Record<string, LiveCompanyField>;

/** Поля компании и контакта портала — вход отчёта карты полей. */
export type LivePortalFields = Readonly<
    Record<ImportFieldEntity, LiveCompanyFields>
>;

/** Тип и множественность UF-поля, которые принимает вид значения. */
export const IMPORT_FIELD_KIND_BITRIX: Readonly<
    Record<ImportFieldKind, { type: string; multiple: boolean }>
> = {
    string: { type: 'string', multiple: false },
    stringMultiple: { type: 'string', multiple: true },
    money: { type: 'money', multiple: false },
    enumeration: { type: 'enumeration', multiple: false },
    enumerationMultiple: { type: 'enumeration', multiple: true },
};

/** Подходит ли поле портала виду значения (тип и множественность). */
export function isImportFieldCompatible(
    kind: ImportFieldKind,
    field: LiveCompanyField,
): boolean {
    const wanted = IMPORT_FIELD_KIND_BITRIX[kind];
    return (
        field.type === wanted.type &&
        Boolean(field.isMultiple) === wanted.multiple
    );
}

/** То же для колонки импорта. */
export function isTargetFieldCompatible(
    target: ImportFieldTarget,
    field: LiveCompanyField,
): boolean {
    return isImportFieldCompatible(IMPORT_FIELD_TARGET_KIND[target], field);
}

/** Тип поля для сообщения: «enumeration, множественное». */
export function describeLiveFieldType(field: LiveCompanyField): string {
    return `${field.type ?? '?'}${field.isMultiple ? ', множественное' : ''}`;
}

/** Человеческое название поля портала (подпись формы, иначе UF-имя). */
export function liveFieldTitle(name: string, field: LiveCompanyField): string {
    const label = [
        field.formLabel,
        field.listLabel,
        field.filterLabel,
        field.title,
    ].find(value => typeof value === 'string' && value.trim() !== '');
    return label?.trim() ?? name;
}

/** Ответ crm.*.fields → поля (кривой ответ — пусто). */
export function parseCompanyLiveFields(response: unknown): LiveCompanyFields {
    const result =
        response && typeof response === 'object'
            ? (response as { result?: unknown }).result
            : undefined;
    return result && typeof result === 'object' && !Array.isArray(result)
        ? (result as LiveCompanyFields)
        : {};
}

/** Что чтению полей нужно от bitrix-инстанса домена. */
export interface CompanyFieldsReader {
    api: {
        call(method: string, data: Record<string, unknown>): Promise<unknown>;
    };
}

const FIELDS_METHOD: Readonly<Record<ImportFieldEntity, string>> = {
    company: 'crm.company.fields',
    contact: 'crm.contact.fields',
};

/** Поля одной сущности портала одним запросом (только чтение). */
export async function fetchEntityLiveFields(
    bitrix: CompanyFieldsReader,
    entity: ImportFieldEntity,
): Promise<LiveCompanyFields> {
    return parseCompanyLiveFields(
        await bitrix.api.call(FIELDS_METHOD[entity], {}),
    );
}

/** Поля компании портала одним запросом (только чтение). */
export async function fetchCompanyLiveFields(
    bitrix: CompanyFieldsReader,
): Promise<LiveCompanyFields> {
    return fetchEntityLiveFields(bitrix, IMPORT_FIELD_ENTITY.company);
}

/** Поля компании и контакта — по очереди, двумя запросами. */
export async function fetchPortalLiveFields(
    bitrix: CompanyFieldsReader,
): Promise<LivePortalFields> {
    const company = await fetchCompanyLiveFields(bitrix);
    const contact = await fetchEntityLiveFields(
        bitrix,
        IMPORT_FIELD_ENTITY.contact,
    );
    return { company, contact };
}
