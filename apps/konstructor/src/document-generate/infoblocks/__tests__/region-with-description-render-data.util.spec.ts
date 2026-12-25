import type { ComplectDto, ComplectInfoblockValueDto } from '../../dto';
import { INFOBLOCK_GROUP_TYPE } from '../../dto/complect/complect.type';
import {
    ALL_REGIONS_INFOBLOCK_CODE,
    ALL_REGIONS_LEGISLATION,
    getRegionInfoblockData,
    isAllRegionsBlock,
    REGION_LEGISLATION_NAME,
} from '../utils/region-infoblock.util';
import { getRegionsWithDescriptionData } from '../utils/region-with-description-render-data.util';

/**
 * Региональная строка наполнения КП. Блоки собраны в той форме, в какой их
 * присылает фронт (build-complect-groups): корень reg несёт законодательство
 * первого региона в title, остальные регионы идут блоками isRegion.
 */
const GENERIC = 'Региональное законодательство';
const ALL_REGIONS = 'Законодательство всех регионов России';
const STAV = 'Законодательство Ставропольского края';
const MSK = 'Законодательство Москвы';
const SPB = 'Законодательство Санкт-Петербурга';

const block = (
    code: string,
    patch: Partial<ComplectInfoblockValueDto> = {},
): ComplectInfoblockValueDto => ({
    code,
    name: code,
    title: code,
    number: 0,
    checked: true,
    weight: 1,
    description: null,
    isLa: false,
    isRegion: false,
    subtitle: null,
    ...patch,
});

/** Корень reg: название каталога, в title — законодательство первого региона */
const root = (
    title: string,
    patch: Partial<ComplectInfoblockValueDto> = {},
): ComplectInfoblockValueDto =>
    block('reg', { name: GENERIC, title, weight: 0.5, ...patch });

/** Дополнительный регион: блок isRegion со своим законодательством в title */
const region = (
    code: string,
    name: string,
    title: string,
): ComplectInfoblockValueDto =>
    block(code, {
        name,
        title,
        weight: 0.5,
        description: title,
        isRegion: true,
    });

/** Все регионы при корне reg: фраза стоит в name и title корня */
const rootAllRegions = (): ComplectInfoblockValueDto =>
    root(ALL_REGIONS, { name: ALL_REGIONS });

/** Все регионы без корня: один блок isRegion с кодом all_regions */
const allRegionsBlock = (): ComplectInfoblockValueDto =>
    region('all_regions', ALL_REGIONS, ALL_REGIONS);

const npa = (...value: ComplectInfoblockValueDto[]): ComplectDto => ({
    groupsName: 'Нормативно-правовые акты',
    type: INFOBLOCK_GROUP_TYPE.NPA,
    value,
});

const cons = (...value: ComplectInfoblockValueDto[]): ComplectDto => ({
    groupsName: 'Консультационные материалы',
    type: INFOBLOCK_GROUP_TYPE.CONS,
    value,
});

const RUS = block('rus', { name: 'Законодательство России' });
const OTHER = [cons(block('cons1', { name: 'Энциклопедия решений' }))];

/** Строка «все регионы»: фраза в названии, описаний нет */
const ALL_REGIONS_ROW = {
    name: ALL_REGIONS,
    infoblock: ALL_REGIONS,
    smallDescription: '',
    mediumDescription: '',
    bigDescription: '',
};

/** Строка с перечнем регионов: общее название и перечень во всех описаниях */
const listRow = (list: string) => ({
    name: GENERIC,
    infoblock: list,
    smallDescription: list,
    mediumDescription: list,
    bigDescription: list,
});

describe('региональная строка наполнения КП', () => {
    it('константы совпадают с фразами, которые печатаются в документах', () => {
        expect(REGION_LEGISLATION_NAME).toBe(GENERIC);
        expect(ALL_REGIONS_LEGISLATION).toBe(ALL_REGIONS);
        expect(ALL_REGIONS_INFOBLOCK_CODE).toBe('all_regions');
    });

    describe('все регионы каталога', () => {
        it('корень reg несёт фразу: она становится названием строки, описания пусты', () => {
            const complect = [npa(RUS, rootAllRegions()), ...OTHER];

            expect(getRegionsWithDescriptionData(complect)).toEqual(
                ALL_REGIONS_ROW,
            );
            expect(getRegionInfoblockData(complect).hasAllRegions).toBe(true);
        });

        it('корня нет, пришёл блок all_regions: строка та же', () => {
            const complect = [npa(RUS, allRegionsBlock()), ...OTHER];

            expect(getRegionsWithDescriptionData(complect)).toEqual(
                ALL_REGIONS_ROW,
            );
            expect(getRegionInfoblockData(complect).hasAllRegions).toBe(true);
        });

        it('блок all_regions узнаётся по коду и без фразы в названии', () => {
            const complect = [
                npa(RUS, region('all_regions', 'Все регионы', 'Все регионы')),
            ];

            expect(getRegionsWithDescriptionData(complect)).toEqual(
                ALL_REGIONS_ROW,
            );
        });

        it('фраза только в name корня (title пуст): строка та же', () => {
            const complect = [
                npa(RUS, block('reg', { name: ALL_REGIONS, title: undefined })),
            ];

            expect(getRegionsWithDescriptionData(complect)).toEqual(
                ALL_REGIONS_ROW,
            );
        });

        it('корень и блок all_regions пришли вместе: строка одна', () => {
            const complect = [npa(RUS, rootAllRegions(), allRegionsBlock())];

            expect(
                getRegionInfoblockData(complect).totalRegionsBlocks,
            ).toHaveLength(1);
            expect(getRegionsWithDescriptionData(complect)).toEqual(
                ALL_REGIONS_ROW,
            );
        });
    });

    describe('остальные наполнения печатаются как раньше', () => {
        it('один регион в корне: общее название, законодательство региона в описаниях', () => {
            const complect = [npa(RUS, root(STAV)), ...OTHER];

            expect(getRegionsWithDescriptionData(complect)).toEqual(
                listRow(STAV),
            );
            expect(getRegionInfoblockData(complect).hasAllRegions).toBe(false);
        });

        it('несколько регионов: перечень через запятую, корень последним', () => {
            const complect = [
                npa(
                    RUS,
                    root(STAV),
                    region('msk', 'Москва', MSK),
                    region('spb', 'Санкт-Петербург', SPB),
                ),
                ...OTHER,
            ];

            expect(getRegionsWithDescriptionData(complect)).toEqual(
                listRow(`${MSK}, ${SPB}, ${STAV}`),
            );
            expect(getRegionInfoblockData(complect).hasAllRegions).toBe(false);
        });

        it('регионы блоками isRegion без корня: перечень в порядке блоков', () => {
            const complect = [
                npa(
                    RUS,
                    region('msk', 'Москва', MSK),
                    region('spb', 'Санкт-Петербург', SPB),
                ),
            ];

            expect(getRegionsWithDescriptionData(complect)).toEqual(
                listRow(`${MSK}, ${SPB}`),
            );
        });

        it('регион, чьё законодательство совпало с корнем, в перечне один раз', () => {
            const complect = [
                npa(RUS, root(STAV), region('stav', 'Ставрополье', STAV)),
            ];

            expect(getRegionsWithDescriptionData(complect)).toEqual(
                listRow(STAV),
            );
        });

        it('корень без регионов несёт название каталога: результат прежний', () => {
            const complect = [npa(RUS, root(GENERIC))];

            expect(getRegionsWithDescriptionData(complect)).toEqual(
                listRow(GENERIC),
            );
            expect(getRegionInfoblockData(complect).hasAllRegions).toBe(false);
        });

        it('фраза «все регионы» рядом с обычным регионом: перечень, как раньше', () => {
            const complect = [
                npa(RUS, rootAllRegions(), region('msk', 'Москва', MSK)),
            ];

            expect(getRegionsWithDescriptionData(complect)).toEqual(
                listRow(`${MSK}, ${ALL_REGIONS}`),
            );
            expect(getRegionInfoblockData(complect).hasAllRegions).toBe(false);
        });

        it('регионов нет: признака «все регионы» нет', () => {
            const complect = [npa(RUS), ...OTHER];
            const data = getRegionInfoblockData(complect);

            expect(data.hasAnyRegion).toBe(false);
            expect(data.hasAllRegions).toBe(false);
        });
    });

    describe('признак блока «все регионы»', () => {
        it('код all_regions или фраза в названии, которое идёт в документ', () => {
            expect(isAllRegionsBlock(allRegionsBlock())).toBe(true);
            expect(isAllRegionsBlock(rootAllRegions())).toBe(true);
            expect(
                isAllRegionsBlock(
                    block('reg', { name: ALL_REGIONS, title: undefined }),
                ),
            ).toBe(true);
        });

        it('обычный регион и корень с названием каталога признака не несут', () => {
            expect(isAllRegionsBlock(root(STAV))).toBe(false);
            expect(isAllRegionsBlock(root(GENERIC))).toBe(false);
            expect(isAllRegionsBlock(region('msk', 'Москва', MSK))).toBe(false);
            // в документ идёт title: фраза в name при другом title не считается
            expect(isAllRegionsBlock(root(STAV, { name: ALL_REGIONS }))).toBe(
                false,
            );
        });
    });
});
