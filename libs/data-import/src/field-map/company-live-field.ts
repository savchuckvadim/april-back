import {
    ImportFieldKind,
    ImportFieldTarget,
    IMPORT_FIELD_TARGET_KIND,
} from '../write/import-field-target.const';

/** Поле компании портала из ответа crm.company.fields. */
export interface LiveCompanyField {
    type?: string;
    isMultiple?: boolean;
    title?: string;
    formLabel?: string;
    listLabel?: string;
    filterLabel?: string;
    items?: { ID?: string | number; VALUE?: string }[];
}

/** Поля компании портала: UF-имя → описание. */
export type LiveCompanyFields = Record<string, LiveCompanyField>;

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

/** Ответ crm.company.fields → поля (кривой ответ — пусто). */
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

/** Поля компании портала одним запросом (только чтение). */
export async function fetchCompanyLiveFields(
    bitrix: CompanyFieldsReader,
): Promise<LiveCompanyFields> {
    return parseCompanyLiveFields(
        await bitrix.api.call('crm.company.fields', {}),
    );
}
