import {
    IMPORT_FIELD_ENTITY,
    IMPORT_FIELD_TARGET_ENTITY,
    IMPORT_FIELD_TARGET_KIND,
    IMPORT_FIELD_TARGET_LABEL,
    IMPORT_FIELD_TARGETS,
    ImportFieldEntity,
    ImportFieldKind,
    ImportFieldMapOverride,
    ImportFieldTarget,
    UF_COMPANY_FIELD_NAME,
} from '../write/import-field-target.const';
import {
    describeLiveFieldType,
    isImportFieldCompatible,
    LiveCompanyFields,
    liveFieldTitle,
    LivePortalFields,
} from './company-live-field';
import { ImportOwnField, importTargetOwnField } from './import-own-field';
import type { IField } from '@lib/portal-lib/portal/interfaces/portal.interface';

/**
 * Состояние колонки импорта на портале:
 * - our_installed — сопоставления нет, наше поле стоит и подходит;
 * - mapped — сопоставлена с полем клиента, поле есть и подходит;
 * - missing — сопоставления нет и нашего поля нет (колонка пропускается);
 * - mapped_broken — сопоставлена, но поля на портале нет или тип другой.
 */
export const IMPORT_FIELD_STATUSES = [
    'our_installed',
    'mapped',
    'missing',
    'mapped_broken',
] as const;
export type ImportFieldStatus = (typeof IMPORT_FIELD_STATUSES)[number];
export const IMPORT_FIELD_STATUS = Object.freeze({
    our_installed: 'our_installed',
    mapped: 'mapped',
    missing: 'missing',
    mapped_broken: 'mapped_broken',
} as const satisfies { [Status in ImportFieldStatus]: Status });

/** Что отчёту и preflight нужно от PortalModel. */
export interface ImportPortalFields {
    getCompanyFieldByCode(code: string): IField | undefined;
    getContactField(code: string): IField | undefined;
    getFieldBitrixId(field: IField): string;
}

/** Наше поле колонки и его состояние на портале. */
export interface ImportOwnFieldState {
    code: string;
    name: string;
    type: string;
    multiple: boolean;
    /** UF-имя: из модели портала, иначе — каким оно станет после установки. */
    fieldName: string;
    /** Поле с этим именем есть на портале. */
    onPortal: boolean;
    /** Поле записано в модель портала (импорт находит его по коду). */
    inPortalModel: boolean;
    /** Стоит, подходит по типу и есть в модели — импорт пишет в него. */
    installed: boolean;
}

/** Текущее сопоставление колонки из настройки. */
export interface ImportFieldMappingState {
    fieldName: string;
    /** Название поля на портале; поля нет — null. */
    title: string | null;
    type: string | null;
    multiple: boolean;
    exists: boolean;
    compatible: boolean;
}

/** Поле портала, подходящее колонке по типу. */
export interface ImportFieldCandidate {
    fieldName: string;
    title: string;
}

export interface ImportFieldReportRow {
    target: ImportFieldTarget;
    /** Чьё это поле: компании или контакта. */
    entity: ImportFieldEntity;
    label: string;
    kind: ImportFieldKind;
    ownField: ImportOwnFieldState | null;
    mapping: ImportFieldMappingState | null;
    status: ImportFieldStatus;
    /** Что не так — словами (для mapped_broken и missing), иначе null. */
    problem: string | null;
    /**
     * Можно поставить наше поле: оно есть у колонки, ещё не стоит, и на
     * портале нет поля с тем же именем другого типа (тип поля Битрикс не меняет).
     */
    canInstall: boolean;
    candidates: ImportFieldCandidate[];
}

export interface ImportFieldReportInput {
    override: ImportFieldMapOverride;
    /** Живые поля компании и контакта. */
    live: LivePortalFields;
    /** UF-имя нашего поля из модели портала по коду; нет — null. */
    modelFieldName: ImportModelFieldName;
}

/** «Сущность, код» → UF-имя поля в модели портала; поля нет — null. */
export type ImportModelFieldName = (
    entity: ImportFieldEntity,
    code: string,
) => string | null;

/** Наше поле сущности в модели портала. */
export const portalFieldByCode = (
    portal: ImportPortalFields,
    entity: ImportFieldEntity,
    code: string,
): IField | undefined =>
    entity === IMPORT_FIELD_ENTITY.contact
        ? portal.getContactField(code)
        : portal.getCompanyFieldByCode(code);

/** PortalModel → функция «сущность, код → UF-имя» для отчёта. */
export function portalModelFieldName(
    portal: ImportPortalFields,
): ImportModelFieldName {
    return (entity, code) => {
        const field = portalFieldByCode(portal, entity, code);
        return field ? portal.getFieldBitrixId(field) : null;
    };
}

function ownState(
    own: ImportOwnField,
    input: ImportFieldReportInput,
): ImportOwnFieldState {
    const modelName = input.modelFieldName(own.entity, own.code);
    const fieldName = modelName ?? own.fieldName;
    const live = input.live[own.entity][fieldName];
    return {
        code: own.code,
        name: own.name,
        type: own.type,
        multiple: own.multiple,
        fieldName,
        onPortal: !!live,
        inPortalModel: !!modelName,
        installed:
            !!modelName && !!live && isImportFieldCompatible(own.kind, live),
    };
}

function mappingState(
    fieldName: string,
    kind: ImportFieldKind,
    live: LiveCompanyFields,
): ImportFieldMappingState {
    const field = live[fieldName];
    return {
        fieldName,
        title: field ? liveFieldTitle(fieldName, field) : null,
        type: field?.type ?? null,
        multiple: Boolean(field?.isMultiple),
        exists: !!field,
        compatible: !!field && isImportFieldCompatible(kind, field),
    };
}

function candidates(
    kind: ImportFieldKind,
    live: LiveCompanyFields,
): ImportFieldCandidate[] {
    return Object.entries(live)
        .filter(
            ([name, field]) =>
                UF_COMPANY_FIELD_NAME.test(name) &&
                isImportFieldCompatible(kind, field),
        )
        .map(([name, field]) => ({
            fieldName: name,
            title: liveFieldTitle(name, field),
        }))
        .sort((a, b) => a.title.localeCompare(b.title, 'ru'));
}

function problemOf(
    kind: ImportFieldKind,
    status: ImportFieldStatus,
    mapping: ImportFieldMappingState | null,
    own: ImportOwnFieldState | null,
    live: LiveCompanyFields,
): string | null {
    if (status === IMPORT_FIELD_STATUS.mapped_broken && mapping) {
        const field = live[mapping.fieldName];
        return field
            ? `Поле ${mapping.fieldName} другого типа (${describeLiveFieldType(field)}).`
            : `Поля ${mapping.fieldName} нет на портале.`;
    }
    if (status !== IMPORT_FIELD_STATUS.missing) return null;
    if (!own) return 'Своего поля у колонки нет — сопоставьте с полем портала.';
    const field = live[own.fieldName];
    if (field && !isImportFieldCompatible(kind, field))
        return `На портале есть поле ${own.fieldName} другого типа (${describeLiveFieldType(field)}) — сопоставьте колонку с подходящим полем.`;
    if (field && !own.inPortalModel)
        return `Поле ${own.fieldName} есть на портале, но не записано в модель портала — установите его ещё раз.`;
    return 'Поле не установлено — колонка пропускается при загрузке.';
}

function canInstallOwn(
    kind: ImportFieldKind,
    own: ImportOwnFieldState | null,
    live: LiveCompanyFields,
): boolean {
    if (!own || own.installed) return false;
    const field = live[own.fieldName];
    return !field || isImportFieldCompatible(kind, field);
}

/** Одна колонка: наше поле, сопоставление, статус, кандидаты. */
export function buildImportFieldReportRow(
    target: ImportFieldTarget,
    input: ImportFieldReportInput,
): ImportFieldReportRow {
    const kind = IMPORT_FIELD_TARGET_KIND[target];
    const entity = IMPORT_FIELD_TARGET_ENTITY[target];
    const live = input.live[entity];
    const ownSpec = importTargetOwnField(target);
    const own = ownSpec ? ownState(ownSpec, input) : null;
    const mappedName = input.override[target];
    const mapping = mappedName ? mappingState(mappedName, kind, live) : null;
    const status: ImportFieldStatus = mapping
        ? mapping.compatible
            ? IMPORT_FIELD_STATUS.mapped
            : IMPORT_FIELD_STATUS.mapped_broken
        : own?.installed
          ? IMPORT_FIELD_STATUS.our_installed
          : IMPORT_FIELD_STATUS.missing;
    return {
        target,
        entity,
        label: IMPORT_FIELD_TARGET_LABEL[target],
        kind,
        ownField: own,
        mapping,
        status,
        problem: problemOf(kind, status, mapping, own, live),
        canInstall: canInstallOwn(kind, own, live),
        candidates: candidates(kind, live),
    };
}

/** Отчёт по всем колонкам импорта в порядке реестра. */
export function buildImportFieldReport(
    input: ImportFieldReportInput,
): ImportFieldReportRow[] {
    return IMPORT_FIELD_TARGETS.map(target =>
        buildImportFieldReportRow(target, input),
    );
}
