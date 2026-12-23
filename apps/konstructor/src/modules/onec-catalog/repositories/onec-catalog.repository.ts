import { PageSlice, PageWindow } from '@lib/shared';
import {
    OnecCatalogItem,
    OnecMapping,
    OnecMappingEntity,
    ParsedCatalogItem,
} from '../type/onec-catalog.type';
import { CatalogImportPlan } from '../lib/plan-catalog-import';

/** Справочник портала: сколько элементов, удалённых и папок. */
export interface OnecCatalogSummary {
    readonly catalog: string;
    readonly total: number;
    readonly removed: number;
    readonly folders: number;
}

/** Фильтр списка элементов справочника. */
export interface OnecCatalogItemFilter {
    readonly catalog?: string | null;
    /** Подстрока имени или кода. */
    readonly search?: string | null;
    readonly includeRemoved?: boolean;
}

/** Правка элемента руками. */
export interface OnecCatalogItemPatch {
    readonly name?: string;
    readonly code?: string | null;
    /** Вернуть удалённый элемент. */
    readonly restore?: boolean;
}

/** Строка соответствия на запись; itemKey null — снять. */
export interface OnecMappingWrite {
    readonly entityCode: string;
    readonly catalog: string;
    readonly itemKey: string | null;
    readonly source: 'auto' | 'manual';
}

/** Наша запись каталога для экрана соответствий. */
export interface OnecMappableEntity {
    readonly code: string;
    readonly name: string;
    /** Имена для автоподбора (полное, короткое). */
    readonly names: readonly (string | null | undefined)[];
    /** Подсказка человеку: тип поставки, ИНН, номер. */
    readonly hint: string | null;
    readonly inn?: string | null;
}

/**
 * Справочники 1С и соответствия: доступ к данным. Абстрактный класс — токен
 * провайдера Nest.
 */
export abstract class OnecCatalogRepository {
    abstract findPortalDomain(portalId: number): Promise<string | null>;

    abstract summary(portalId: number): Promise<OnecCatalogSummary[]>;

    abstract listItems(
        portalId: number,
        filter: OnecCatalogItemFilter,
        window: PageWindow,
    ): Promise<PageSlice<OnecCatalogItem>>;

    /** Все элементы справочника, с удалёнными, в порядке выгрузки. */
    abstract itemsOf(
        portalId: number,
        catalogs: readonly string[],
    ): Promise<OnecCatalogItem[]>;

    /**
     * Загрузка одного справочника одной транзакцией: новые, изменённые,
     * удалённые, восстановленные; переезд соответствий на новый ключ.
     */
    abstract applyImport(
        portalId: number,
        plan: CatalogImportPlan,
    ): Promise<void>;

    abstract updateItem(
        portalId: number,
        id: string,
        patch: OnecCatalogItemPatch,
    ): Promise<OnecCatalogItem | null>;

    abstract mappings(
        portalId: number,
        entityType?: OnecMappingEntity | null,
    ): Promise<OnecMapping[]>;

    /** Соответствия, ссылающиеся на элементы справочника (для переезда). */
    abstract mappingsByItems(
        portalId: number,
        catalog: string,
        itemKeys: readonly string[],
    ): Promise<OnecMapping[]>;

    /**
     * Записать соответствия типа. Для сущностей с одним справочником из
     * нескольких (`singleTarget`) прежние строки других справочников того же
     * кода снимаются.
     */
    abstract writeMappings(
        portalId: number,
        entityType: OnecMappingEntity,
        entries: readonly OnecMappingWrite[],
        singleTarget: boolean,
    ): Promise<number>;

    abstract complects(): Promise<OnecMappableEntity[]>;
    abstract supplies(): Promise<OnecMappableEntity[]>;
    abstract infoblocks(): Promise<OnecMappableEntity[]>;
    /** Типы поставок каталога: из них виды договора «тип:бюджет». */
    abstract supplyTypes(): Promise<string[]>;
    /**
     * Менеджеры счетов портала: id пользователя Битрикса и имя из снимка.
     * Менеджер счёта — ответственный сделки из подписи (`manager_user_id`),
     * у старых строк — кто выставил счёт (`user_id`).
     */
    abstract managers(portalId: number): Promise<OnecMappableEntity[]>;
    /** Код комплекта по легаси-номеру строки счёта. */
    abstract complectCodeByNumber(number: number): Promise<string | null>;
}

export type { ParsedCatalogItem };
