import type { InfoblockEntity } from '@lib/garant/infoblock';
import type { ComplectDto } from '../../dto';
import type { IInfblockRenderData } from '../infoblock-render-data.service';
import { REGION_LEGISLATION_NAME } from './region-infoblock.util';

/**
 * Блок каталога с общим названием «Региональное законодательство»: в поле
 * infoblock (одно название для шаблонов, которые печатают блок одной
 * строкой) у него идёт краткое описание.
 *
 * Региональные блоки наполнения до этой проверки не доходят: корень reg,
 * блоки isRegion и блок «все регионы» вырезаны из групп до обхода
 * (totalPreparedGroupsWithoutRegions), и код reg из каталога не
 * запрашивается. Их строку целиком собирает getRegionsWithDescriptionData.
 * Проверка срабатывает только для блока каталога с таким же названием под
 * другим кодом.
 */
const isRegionLegislationInfoblock = (
    infoblock: InfoblockEntity | undefined,
): boolean => infoblock?.name === REGION_LEGISLATION_NAME;

/**
 * Строка наполнения для документа: название и описания из каталога
 * инфоблоков, а чего там нет, берётся из самой строки. Так печатаются и
 * услуги без своего инфоблока (подсервисы СТАР, академия).
 */
export const toInfoblockRenderData = (
    value: ComplectDto['value'][number],
    infoblocks: readonly InfoblockEntity[],
): IInfblockRenderData => {
    const infoblock = infoblocks.find(item => item.code === value.code);
    const name = infoblock?.name || value.title || value.name || '';
    const description = value.description || '';
    return {
        name,
        infoblock: isRegionLegislationInfoblock(infoblock)
            ? infoblock?.shortDescription || ''
            : name,
        smallDescription: infoblock?.shortDescription || description,
        mediumDescription: infoblock?.descriptionForSale || description,
        bigDescription: infoblock?.description || description,
    };
};
