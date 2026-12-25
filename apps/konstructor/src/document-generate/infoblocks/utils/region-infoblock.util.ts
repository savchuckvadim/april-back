import { ComplectDto, ComplectInfoblockValueDto } from '../../dto';

export interface IRegionInfoblock {
    hasRootRegion: boolean;
    rootRegionGroup: ComplectDto | undefined;
    rootRegionInfoblockBlock: ComplectInfoblockValueDto | undefined;
    regionsFromInfoblocks: ComplectInfoblockValueDto[];
    hasDoubleRegion: boolean;
    rigionInfoblocksWithoutRootRegion: ComplectInfoblockValueDto[];
    totalRegionsBlocks: ComplectInfoblockValueDto[];
    totalPreparedGroupsWithoutRegions: ComplectDto[];
    totalPreparedGroupsWithRegions: ComplectDto[];
    hasAnyRegion: boolean;
    /** В наполнении все регионы каталога: региональные блоки сведены к одной строке */
    hasAllRegions: boolean;
}

export const REGION_INFOBLOCK_CODE = 'reg';

/**
 * Общее название регионального законодательства: так называется корневой
 * блок reg в каталоге и строка КП с перечнем регионов.
 */
export const REGION_LEGISLATION_NAME = 'Региональное законодательство';

/**
 * Название законодательства, когда в наполнении все регионы каталога
 * («Гарант-Максимум. Вся Россия»). Отдельного флага в запросе нет: фронт
 * присылает эту фразу в name и title корневого блока reg; когда корня в
 * наполнении нет — одним блоком с кодом all_regions.
 *
 * Вторая копия фразы живёт на фронте: ALL_REGIONS_LEGISLATION в
 * front/apps/konstructor/modules/entities/composition/lib/all-regions.util.ts.
 * Менять обе вместе, иначе корневой блок перестанет узнаваться.
 */
export const ALL_REGIONS_LEGISLATION = 'Законодательство всех регионов России';

/** Код блока «все регионы», которым фронт заменяет перечень, когда корня reg нет */
export const ALL_REGIONS_INFOBLOCK_CODE = 'all_regions';

/** Блок несёт «все регионы»: по коду или по названию, которое идёт в документ */
export const isAllRegionsBlock = (iBlock: ComplectInfoblockValueDto): boolean =>
    iBlock.code === ALL_REGIONS_INFOBLOCK_CODE ||
    (iBlock.title || iBlock.name) === ALL_REGIONS_LEGISLATION;

const NPA_FROM_FRONT_GROUP_NAME = 'Нормативно-правовые акты';
export const getRegionInfoblockData = (
    complect: ComplectDto[],
): IRegionInfoblock => {
    const isRegionBlock = (iBlock: ComplectInfoblockValueDto): boolean =>
        Boolean(iBlock.isRegion) || iBlock.code === REGION_INFOBLOCK_CODE;

    const hasRootRegion = complect.some(iData =>
        iData.value.some(iBlock => iBlock.code === REGION_INFOBLOCK_CODE),
    );

    const rootRegionGroup: ComplectDto | undefined = complect.find(
        (iData, i) => iData.groupsName === NPA_FROM_FRONT_GROUP_NAME || i === 0,
        // iData.value.some(iBlock => iBlock.code === REGION_INFOBLOCK_CODE),
    );

    const rootRegionInfoblockBlock = rootRegionGroup?.value.find(
        iBlock => iBlock.code === REGION_INFOBLOCK_CODE,
    );

    //только дополнительные регионы без рутового - могут содержать в себе дубль рутового
    const regionsFromInfoblocks =
        rootRegionGroup?.value.filter(iBlock => iBlock.isRegion) ?? [];

    const hasAnyRegion = hasRootRegion || regionsFromInfoblocks.length > 0;

    //проверяем, есть ли дубль рутового региона в дополнительных регионах
    const hasDoubleRegion = regionsFromInfoblocks.some(
        region => region?.title === rootRegionInfoblockBlock?.title,
    );
    //дополнительные регионы без рутового - чистим от дубля
    const rigionInfoblocksWithoutRootRegion = regionsFromInfoblocks.filter(
        region =>
            region?.code !== REGION_INFOBLOCK_CODE &&
            region?.title !== rootRegionInfoblockBlock?.title,
    );

    //итоговые регионы без дублей но со всеми достающими
    //то есть мерджим дополнительные регионы без рутового с рутовым
    //учитывая что впринцепе и тех и других и по отдельности и вместе в теории может не быть

    const totalRegionsBlocks = [
        ...rigionInfoblocksWithoutRootRegion,
        rootRegionInfoblockBlock,
    ].filter(Boolean) as ComplectInfoblockValueDto[];

    // все регионы: перечня нет, каждый оставшийся региональный блок несёт
    // одну и ту же фразу. Рядом с обычным регионом признак не ставится —
    // такое наполнение печатается перечнем, как раньше.
    const hasAllRegions =
        totalRegionsBlocks.length > 0 &&
        totalRegionsBlocks.every(isAllRegionsBlock);

    //и также возвращаем два типа данных - точно такие же как пришли
    //1) группы без регионов

    const totalPreparedGroupsWithoutRegions = complect.map(group => {
        if (!group.value.some(isRegionBlock)) {
            return group;
        }

        const nonRegionBlocks = group.value.filter(
            iBlock => !isRegionBlock(iBlock),
        );
        const value = nonRegionBlocks;
        return {
            ...group,
            value,
        };
    });

    //2) группы с обработанными регионами без дублей и с рутовым то есть с totalRegionsBlocks в группе
    // Остальные блоки в группе и все другие группы остаются неизменными.
    const totalPreparedGroupsWithRegions = complect.map(group => {
        if (!group.value.some(isRegionBlock)) {
            return group;
        }

        const nonRegionBlocks = group.value.filter(
            iBlock => !isRegionBlock(iBlock),
        );
        const value =
            nonRegionBlocks.length > 0
                ? [
                      nonRegionBlocks[0],
                      ...totalRegionsBlocks,
                      ...nonRegionBlocks.slice(1),
                  ]
                : [...totalRegionsBlocks];
        return {
            ...group,
            value,
        };
    });
    return {
        hasRootRegion,
        rootRegionGroup,
        rootRegionInfoblockBlock,
        regionsFromInfoblocks,
        hasDoubleRegion,
        rigionInfoblocksWithoutRootRegion,
        totalRegionsBlocks, // все регионы без дублей
        totalPreparedGroupsWithoutRegions, // группы без регионов
        totalPreparedGroupsWithRegions, // группы с обработанными регионами без дублей и с рутовым то есть с totalRegionsBlocks в группе
        hasAnyRegion,
        hasAllRegions,
    };
};
