import { PBX_SALES_EVENT_FIELD_CODES } from '@lib/portal-lib/pbx-domain/field/type/sales/event/pbx-sales-event-field.type';
import { PBX_SALES_IMPORT_FIELD_CODES } from '@lib/portal-lib/pbx-domain/field/type/sales/import/pbx-sales-import-field.type';
import { PBX_SALES_KONSTRUCTOR_FIELD_CODES } from '@lib/portal-lib/pbx-domain/field/type/sales/konstructor/pbx-sales-konstructor-field.type';

/**
 * Куда пишутся данные импорта: цель карты полей. Одна колонка может уходить
 * в несколько целей («Название списка» — строкой и в список, «Сумма» — в
 * компанию и в контакт). Сущность цели — {@link IMPORT_FIELD_TARGET_ENTITY}.
 */
export const IMPORT_FIELD_TARGETS = [
    'region',
    'segment',
    'listName',
    'listNameList',
    'amount',
    'source',
    'competitors',
    'competitorKit',
    'competitorRaw',
    'inn',
    'innPool',
    'contactAmount',
    'contactCompetitors',
    'contactCompetitorKit',
    'contactCompetitorRaw',
] as const;
export type ImportFieldTarget = (typeof IMPORT_FIELD_TARGETS)[number];

export const IMPORT_FIELD_TARGET = Object.freeze(
    Object.fromEntries(IMPORT_FIELD_TARGETS.map(t => [t, t])) as {
        [Target in ImportFieldTarget]: Target;
    },
);

/** Сущности, чьи поля администрируются картой полей. */
export const IMPORT_FIELD_ENTITIES = ['company', 'contact'] as const;
export type ImportFieldEntity = (typeof IMPORT_FIELD_ENTITIES)[number];
export const IMPORT_FIELD_ENTITY = Object.freeze({
    company: 'company',
    contact: 'contact',
} as const satisfies { [Entity in ImportFieldEntity]: Entity });

/**
 * Чьё поле у цели. Контакту — конкурент и сумма ЕГО строки файла (решение
 * владельца 24.12.2026: строка выгрузки — лицензия и человек, который ею
 * пользуется), компании — всё остальное и общий итог.
 */
export const IMPORT_FIELD_TARGET_ENTITY: Readonly<
    Record<ImportFieldTarget, ImportFieldEntity>
> = {
    region: 'company',
    segment: 'company',
    listName: 'company',
    listNameList: 'company',
    amount: 'company',
    source: 'company',
    competitors: 'company',
    competitorKit: 'company',
    competitorRaw: 'company',
    inn: 'company',
    innPool: 'company',
    contactAmount: 'contact',
    contactCompetitors: 'contact',
    contactCompetitorKit: 'contact',
    contactCompetitorRaw: 'contact',
};

/** Как значение кладётся в поле Битрикса. */
export const IMPORT_FIELD_KINDS = [
    'string',
    'money',
    'enumeration',
    'enumerationMultiple',
    'stringMultiple',
] as const;
export type ImportFieldKind = (typeof IMPORT_FIELD_KINDS)[number];

/** Тип UF-поля портала, который цель принимает. */
export const IMPORT_FIELD_TARGET_KIND: Readonly<
    Record<ImportFieldTarget, ImportFieldKind>
> = {
    region: 'string',
    segment: 'string',
    listName: 'string',
    listNameList: 'enumeration',
    amount: 'money',
    source: 'string',
    competitors: 'enumerationMultiple',
    competitorKit: 'string',
    competitorRaw: 'string',
    inn: 'string',
    innPool: 'stringMultiple',
    contactAmount: 'money',
    contactCompetitors: 'enumerationMultiple',
    contactCompetitorKit: 'string',
    contactCompetitorRaw: 'string',
};

/**
 * Наше поле по умолчанию (код канона; UF-имя — только через PortalModel).
 * null — своего поля нет, цель работает только по переопределению портала
 * (`data_import_field_map`): «Название списка» в список клиента.
 */
export const IMPORT_FIELD_TARGET_DEFAULT_CODE: Readonly<
    Record<ImportFieldTarget, string | null>
> = {
    region: PBX_SALES_IMPORT_FIELD_CODES.op_import_region,
    segment: PBX_SALES_IMPORT_FIELD_CODES.op_import_segment,
    listName: PBX_SALES_IMPORT_FIELD_CODES.op_import_list_name,
    listNameList: null,
    amount: PBX_SALES_IMPORT_FIELD_CODES.op_import_amount,
    source: PBX_SALES_EVENT_FIELD_CODES.client_source,
    competitors: PBX_SALES_EVENT_FIELD_CODES.concurents_multiple,
    competitorKit: PBX_SALES_IMPORT_FIELD_CODES.op_import_concurent_kit,
    competitorRaw: PBX_SALES_IMPORT_FIELD_CODES.op_import_concurent_raw,
    inn: PBX_SALES_KONSTRUCTOR_FIELD_CODES.op_inn,
    innPool: PBX_SALES_KONSTRUCTOR_FIELD_CODES.op_inn_pool,
    // Те же коды, что у компании: поле одно и то же, сущность другая.
    contactAmount: PBX_SALES_IMPORT_FIELD_CODES.op_import_amount,
    contactCompetitors: PBX_SALES_EVENT_FIELD_CODES.concurents_multiple,
    contactCompetitorKit: PBX_SALES_IMPORT_FIELD_CODES.op_import_concurent_kit,
    contactCompetitorRaw: PBX_SALES_IMPORT_FIELD_CODES.op_import_concurent_raw,
};

/** Подпись цели для предупреждений человеку. */
export const IMPORT_FIELD_TARGET_LABEL: Readonly<
    Record<ImportFieldTarget, string>
> = {
    region: 'Регион',
    segment: 'Сегмент клиента',
    listName: 'Название списка (строкой)',
    listNameList: 'Название списка (в список)',
    amount: 'Сумма',
    source: 'Источник',
    competitors: 'Конкуренты',
    competitorKit: 'Комплект конкурента',
    competitorRaw: 'Конкурент (исходный текст)',
    inn: 'ИНН',
    innPool: 'ИНН все связанные',
    contactAmount: 'Сумма',
    contactCompetitors: 'Конкуренты',
    contactCompetitorKit: 'Комплект конкурента',
    contactCompetitorRaw: 'Конкурент (исходный текст)',
};

/**
 * Подпись цели для замечаний: у контакта — с сущностью, иначе «Сумма» не
 * отличить от суммы компании.
 */
export const importTargetTitle = (target: ImportFieldTarget): string =>
    IMPORT_FIELD_TARGET_ENTITY[target] === IMPORT_FIELD_ENTITY.contact
        ? `Контакт: ${IMPORT_FIELD_TARGET_LABEL[target]}`
        : IMPORT_FIELD_TARGET_LABEL[target];

/** Имя пользовательского поля компании или контакта (форма одна). */
export const UF_COMPANY_FIELD_NAME = /^UF_CRM_[A-Z0-9_]+$/;

/** Переопределение портала: цель → UF-имя (настройка data_import_field_map). */
export type ImportFieldMapOverride = Partial<Record<ImportFieldTarget, string>>;

/**
 * Настройка `data_import_field_map` (JSON-строка) → переопределения. Битый
 * JSON, чужие ключи и не UF-имена отбрасываются с предупреждением —
 * загрузка не падает из-за опечатки в админке.
 */
export function parseImportFieldMapSetting(raw: string | null | undefined): {
    override: ImportFieldMapOverride;
    warnings: string[];
} {
    const text = String(raw ?? '').trim();
    if (!text) return { override: {}, warnings: [] };
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        return {
            override: {},
            warnings: [
                'Карта полей загрузки (data_import_field_map) — не JSON, используются поля по умолчанию.',
            ],
        };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {
            override: {},
            warnings: [
                'Карта полей загрузки (data_import_field_map) должна быть объектом «колонка → поле».',
            ],
        };
    }
    const override: ImportFieldMapOverride = {};
    const warnings: string[] = [];
    for (const [key, value] of Object.entries(parsed)) {
        const target = IMPORT_FIELD_TARGETS.find(item => item === key);
        const name =
            typeof value === 'string' ? value.trim().toUpperCase() : '';
        if (!target) {
            warnings.push(
                `Карта полей: неизвестная колонка «${key}» пропущена.`,
            );
            continue;
        }
        if (!UF_COMPANY_FIELD_NAME.test(name)) {
            warnings.push(
                `Карта полей: «${key}» — «${String(value)}» не похоже на поле портала (UF_CRM_…), пропущено.`,
            );
            continue;
        }
        override[target] = name;
    }
    return { override, warnings };
}
