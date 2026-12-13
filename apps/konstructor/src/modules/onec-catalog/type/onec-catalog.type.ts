/**
 * Справочники 1С бухгалтера и соответствия нашему каталогу.
 *
 * Выгрузка бухгалтера (ai/accountant/0412): объект «ключ справочника →
 * записи». У записи guid, code, name, у иерархических — isFolder, у
 * организаций — inn и kpp, у перечисления «ВидДоговора» — name и synonym без
 * guid. Связи элемента с папкой в выгрузке нет.
 */

/** Ключи справочников в выгрузке. */
export const ONEC_CATALOG = {
    complects: 'Комплекты',
    abs: 'Гарант_абс',
    carrier: 'носитель',
    placement: 'размещение',
    delivery: 'доставка',
    periodicity: 'периодичность',
    extraServices: 'доп_усл',
    managers: 'Менеджер',
    blocksBig: 'БлокиБол',
    blocksSmall: 'Блоки_мал',
    blocksOther: 'Блоки_друг',
    blocksProf: 'Блоки_проф',
    serviceKinds: 'ВидыУслугГар',
    organizations: 'Организации',
    contractKinds: 'ВидДоговора',
} as const;

export type OnecCatalogKey = (typeof ONEC_CATALOG)[keyof typeof ONEC_CATALOG];

/** Наши сущности, которые сопоставляются со справочниками 1С. */
export const ONEC_MAPPING_ENTITY = {
    complect: 'complect',
    supply: 'supply',
    infoblock: 'infoblock',
    provider: 'provider',
    manager: 'manager',
    contractKind: 'contract_kind',
} as const;

export type OnecMappingEntity =
    (typeof ONEC_MAPPING_ENTITY)[keyof typeof ONEC_MAPPING_ENTITY];

/**
 * В какие справочники 1С смотрит сущность. Поставка — в четыре сразу; блок —
 * в один из четырёх (какой, решает соответствие).
 */
export const ONEC_MAPPING_TARGETS: Record<
    OnecMappingEntity,
    readonly string[]
> = {
    complect: [ONEC_CATALOG.complects],
    supply: [
        ONEC_CATALOG.carrier,
        ONEC_CATALOG.placement,
        ONEC_CATALOG.delivery,
        ONEC_CATALOG.periodicity,
    ],
    infoblock: [
        ONEC_CATALOG.blocksBig,
        ONEC_CATALOG.blocksSmall,
        ONEC_CATALOG.blocksOther,
        ONEC_CATALOG.blocksProf,
    ],
    provider: [ONEC_CATALOG.organizations],
    manager: [ONEC_CATALOG.managers],
    contract_kind: [ONEC_CATALOG.contractKinds],
};

/** У сущности одно соответствие на все её справочники (блок лежит в одном из четырёх). */
export const SINGLE_TARGET_ENTITIES: readonly OnecMappingEntity[] = [
    ONEC_MAPPING_ENTITY.infoblock,
];

/** Запись выгрузки после разбора. */
export interface ParsedCatalogItem {
    readonly catalog: string;
    /** guid, у перечислений — имя. */
    readonly itemKey: string;
    readonly guid: string | null;
    readonly code: string | null;
    readonly name: string;
    readonly synonym: string | null;
    readonly isFolder: boolean;
    readonly inn: string | null;
    readonly kpp: string | null;
    /** Порядок в выгрузке. */
    readonly position: number;
    readonly data: Record<string, unknown>;
}

/** Элемент справочника в БД. */
export interface OnecCatalogItem extends ParsedCatalogItem {
    readonly id: string;
    readonly portalId: number;
    readonly removedAt: Date | null;
}

/** Ссылка на элемент для детализации и экранов. */
export interface OnecItemRef {
    readonly catalog: string;
    readonly itemKey: string;
    readonly guid: string | null;
    readonly code: string | null;
    readonly name: string;
    /** Элемент исчез из последней выгрузки. */
    readonly removed: boolean;
}

/** Соответствие «наш код → элемент 1С». */
export interface OnecMapping {
    readonly entityType: OnecMappingEntity;
    readonly entityCode: string;
    readonly catalog: string;
    readonly itemKey: string;
    readonly source: 'auto' | 'manual';
}

/** Итог загрузки одного справочника. */
export interface CatalogImportSection {
    readonly catalog: string;
    readonly created: number;
    readonly updated: number;
    readonly removed: number;
    readonly restored: number;
    readonly unchanged: number;
}

/** Соответствие, переехавшее на элемент с тем же кодом и именем, но новым guid. */
export interface MovedMapping {
    readonly entityType: string;
    readonly entityCode: string;
    readonly catalog: string;
    readonly fromKey: string;
    readonly toKey: string;
    readonly name: string;
}

export interface CatalogImportReport {
    readonly dryRun: boolean;
    readonly sections: readonly CatalogImportSection[];
    /** Ключи выгрузки, которых мы не знаем: загружены как есть. */
    readonly unknownCatalogs: readonly string[];
    /** Записи без имени или с повтором ключа: пропущены. */
    readonly skipped: readonly string[];
    readonly movedMappings: readonly MovedMapping[];
}
