import type {
    AppFeatureCode,
    AppFeatureComposition,
    AppPartCode,
} from '@lib/portal-lib/store/app-settings';
import type { PeopleListCode } from '../people/people-lists.registry';

/**
 * Вкладка портала «Возможности» в админке: что умеет приложение April, что
 * каждой возможности нужно и что из этого у портала уже стоит. Только
 * чтение базы — ничего не ставит и не включает, в Битрикс24 не ходит.
 */

/**
 * Состояние возможности: `ready` — всё известное сделано; `partial` —
 * сделано не всё; `off` — ничего не сделано; `unknown` — по базе не видно.
 */
export const FEATURE_STATUSES = ['ready', 'partial', 'off', 'unknown'] as const;
export type FeatureStatus = (typeof FEATURE_STATUSES)[number];

/** Что нужно возможности; порядок — порядок в ответе. */
export const FEATURE_REQUIREMENT_KINDS = [
    'widget',
    'settings',
    'entities',
] as const;
export type FeatureRequirementKind = (typeof FEATURE_REQUIREMENT_KINDS)[number];

/** `ok` — стоит; `todo` — нужно сделать; `unknown` — по базе не видно. */
export const FEATURE_REQUIREMENT_STATUSES = ['ok', 'todo', 'unknown'] as const;
export type FeatureRequirementStatus =
    (typeof FEATURE_REQUIREMENT_STATUSES)[number];

/** Страница админки, где это ставится сегодня. */
export interface FeatureLink {
    title: string;
    /** Путь админки с подставленным id портала. */
    href: string;
}

export interface FeatureRequirement {
    kind: FeatureRequirementKind;
    title: string;
    status: FeatureRequirementStatus;
    /** Пояснение по-русски; null — добавить нечего. */
    detail: string | null;
    link: FeatureLink | null;
}

/** Рассылка возможности и сколько людей её получает. */
export interface FeatureRecipients {
    code: PeopleListCode;
    title: string;
    count: number;
}

/** Установка одной кнопкой — пока заглушка. */
export interface FeatureInstall {
    available: false;
    note: string;
}

export const FEATURE_INSTALL_STUB: FeatureInstall = {
    available: false,
    note: 'Установка одной кнопкой появится позже',
};

export interface FeatureView {
    code: AppFeatureCode;
    part: AppPartCode;
    title: string;
    description: string;
    composition: AppFeatureComposition;
    status: FeatureStatus;
    /** Виджеты, затем настройки, затем поля и списки. */
    requirements: FeatureRequirement[];
    recipients: FeatureRecipients[];
    install: FeatureInstall;
}

/** Часть приложения и включена ли она порталу. */
export interface FeaturePartView {
    code: AppPartCode;
    title: string;
    enabled: boolean;
}

export interface PortalFeatures {
    parts: FeaturePartView[];
    features: FeatureView[];
}
