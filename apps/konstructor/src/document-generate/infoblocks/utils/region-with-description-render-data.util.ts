import { ComplectDto } from '../../dto';
import { IInfblockRenderData } from '../infoblock-render-data.service';
import {
    ALL_REGIONS_LEGISLATION,
    getRegionInfoblockData,
    REGION_LEGISLATION_NAME,
} from './region-infoblock.util';

/**
 * Региональная строка наполнения КП. Обычное наполнение: название —
 * «Региональное законодательство», перечень регионов идёт в поле infoblock
 * и в описания.
 *
 * Все регионы каталога: перечня нет, поэтому фраза «Законодательство всех
 * регионов России» встаёт в название и в поле infoblock, описания пусты.
 * Шаблоны и стили, которые печатают название вместе с описанием (таблица и
 * список PDF-КП при любом режиме описаний, кроме «нет»; Word-шаблоны с
 * {name} и {smallDescription}, {mediumDescription} или {bigDescription}),
 * с непустым описанием напечатали бы эту фразу дважды. Пустое описание они
 * уже умеют: так печатаются блоки, у которых описания в каталоге нет.
 */
export const getRegionsWithDescriptionData = (
    complect: ComplectDto[],
): IInfblockRenderData => {
    const { totalRegionsBlocks, hasAllRegions } =
        getRegionInfoblockData(complect);

    if (hasAllRegions) {
        return {
            name: ALL_REGIONS_LEGISLATION,
            infoblock: ALL_REGIONS_LEGISLATION,
            smallDescription: '',
            mediumDescription: '',
            bigDescription: '',
        };
    }

    const regionsDescription = totalRegionsBlocks
        .map(region => region.title || region.name)
        .join(', ');

    return {
        name: REGION_LEGISLATION_NAME,
        infoblock: regionsDescription,
        smallDescription: regionsDescription,
        mediumDescription: regionsDescription,
        bigDescription: regionsDescription,
    };
};
