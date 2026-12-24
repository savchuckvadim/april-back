import type { PbxConcurentBrandCode } from '@lib/portal-lib/pbx-domain/field/type/sales/event/concurents/pbx-concurents-dictionary.const';
import {
    ImportFieldKind,
    ImportFieldTarget,
} from './import-field-target.const';

/** Что делать с компанией загрузки. */
export const IMPORT_COMPANY_ACTIONS = ['create', 'merge', 'skip'] as const;
export type ImportCompanyAction = (typeof IMPORT_COMPANY_ACTIONS)[number];
export const IMPORT_COMPANY_ACTION = Object.freeze({
    create: 'create',
    merge: 'merge',
    skip: 'skip',
} as const satisfies { [Action in ImportCompanyAction]: Action });

/** Поле портала, в которое пишется цель. */
export interface ImportResolvedField {
    target: ImportFieldTarget;
    /** UF-имя на портале. */
    fieldName: string;
    kind: ImportFieldKind;
}

/**
 * Карта полей загрузки, сверенная с порталом (preflight): только поля,
 * которые на портале есть и подходят по типу.
 */
export interface ImportWriteFieldMap {
    fields: Partial<Record<ImportFieldTarget, ImportResolvedField>>;
    /** ID вариантов «Конкурентов» КОМПАНИИ на портале по item-коду. */
    competitorItemIds: Partial<Record<PbxConcurentBrandCode, number>>;
    /** То же для КОНТАКТА: у одинакового списка на другой сущности ID другие. */
    contactCompetitorItemIds: Partial<Record<PbxConcurentBrandCode, number>>;
    /** ID вариантов списка «Название списка»: ключ — значение в нижнем регистре. */
    listNameItemIds: Record<string, number>;
}

/** Шаблоны реквизитов портала. */
export interface ImportRequisitePresets {
    org: number | null;
    ip: number | null;
}

/** Компания портала, в которую дописываем (merge). */
export interface ImportExistingCompany {
    id: number;
    assignedById: number | null;
    /** Текущие значения полей, которые может заполнить загрузка. */
    values: Record<string, unknown>;
}

/** Решение по одной компании загрузки. */
export interface ImportCompanyPlan {
    groupKey: string;
    /** Порядковый номер компании в загрузке (ключи команд). */
    index: number;
    action: ImportCompanyAction;
    /** Ответственный новой компании; у merge — null (не меняем). */
    responsibleId: number | null;
    /** Компания портала для merge. */
    targetCompanyId: number | null;
    warnings: string[];
}

/** Что уже есть в Битриксе от этой компании (продолжение, пачка в полёте). */
export interface ImportCompanyCreated {
    companyId: number | null;
    requisiteId: number | null;
    /** Строки файла, чьи контакты уже созданы: строка → ID. */
    contactIds: Record<number, number>;
}

/** Команда batch с её ролью в группе компании. */
export interface ImportWriteCommand {
    cmd: string;
    method: string;
    params: Record<string, unknown>;
    role: 'company' | 'update' | 'requisite' | 'address' | 'contact';
    /** Строка файла контакта. */
    rowNumber?: number;
}
