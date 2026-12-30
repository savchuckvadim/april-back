import { InfoblockEntity } from '@lib/garant/infoblock';
import type { ComplectDto, ComplectInfoblockValueDto } from '../../dto';
import { INFOBLOCK_GROUP_TYPE } from '../../dto/complect/complect.type';
import {
    IInfblockRenderData,
    InfoblocksRenderDataService,
} from '../infoblock-render-data.service';

/**
 * Данные наполнения КП (Word и PDF) и региональная строка в них. Каталог
 * подменён: блок с кодом X называется «Блок X», описания — «Кратко X»,
 * «Средне X», «Много X». Блоки наполнения собраны в форме фронта.
 */
const GENERIC = 'Региональное законодательство';
const ALL_REGIONS = 'Законодательство всех регионов России';
const STAV = 'Законодательство Ставропольского края';
const MSK = 'Законодательство Москвы';
const SPB = 'Законодательство Санкт-Петербурга';

const entity = (
    code: string,
    patch: Partial<InfoblockEntity> = {},
): InfoblockEntity =>
    Object.assign(new InfoblockEntity(), {
        code,
        name: `Блок ${code}`,
        shortDescription: `Кратко ${code}`,
        descriptionForSale: `Средне ${code}`,
        description: `Много ${code}`,
        ...patch,
    });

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

/** Наполнение: НПА с региональными блоками между двумя обычными и ещё одна группа */
const complectWith = (
    ...regions: ComplectInfoblockValueDto[]
): ComplectDto[] => [
    npa(block('rus'), ...regions, block('npa2')),
    cons(block('cons1')),
];

/** Все регионы при корне reg: фраза стоит в name и title корня */
const withRootAllRegions = (): ComplectDto[] =>
    complectWith(root(ALL_REGIONS, { name: ALL_REGIONS }));

/** Все регионы без корня: один блок isRegion с кодом all_regions */
const withAllRegionsBlock = (): ComplectDto[] =>
    complectWith(region('all_regions', ALL_REGIONS, ALL_REGIONS));

const catalogRow = (code: string): IInfblockRenderData => ({
    name: `Блок ${code}`,
    infoblock: `Блок ${code}`,
    smallDescription: `Кратко ${code}`,
    mediumDescription: `Средне ${code}`,
    bigDescription: `Много ${code}`,
});

/** Строка «все регионы»: фраза в названии, описаний нет */
const ALL_REGIONS_ROW: IInfblockRenderData = {
    name: ALL_REGIONS,
    infoblock: ALL_REGIONS,
    smallDescription: '',
    mediumDescription: '',
    bigDescription: '',
};

/** Строка с перечнем регионов: общее название и перечень во всех описаниях */
const listRow = (list: string): IInfblockRenderData => ({
    name: GENERIC,
    infoblock: list,
    smallDescription: list,
    mediumDescription: list,
    bigDescription: list,
});

const createService = (catalog: InfoblockEntity[] = []) => {
    const infoblocks = {
        getInfoblocksByCodse: jest.fn((codes: string[]) =>
            Promise.resolve(
                codes.map(
                    code =>
                        catalog.find(item => item.code === code) ??
                        entity(code),
                ),
            ),
        ),
    };
    const service = new InfoblocksRenderDataService(infoblocks as never);
    return { service, infoblocks };
};

/** Всё, что сервис отдал строками: по группам, списком, колонками, по типам */
const allRows = async (
    service: InfoblocksRenderDataService,
    complect: ComplectDto[],
): Promise<IInfblockRenderData[]> => {
    const groups = await service.getInfoblocksByGroupsData(complect);
    const simple = await service.getSimpleInfoblocksData(complect);
    const columns = await service.getSimpleByColumnsQuantityData(complect, 2);
    const separated = await service.getGroupsSeparatedData(complect);
    return [
        ...groups.flatMap(group => group.infoblocks),
        ...simple,
        ...columns.flat(),
        ...separated.NPA,
        ...separated.Comments,
        ...separated.FreeBlocks,
    ];
};

describe('InfoblocksRenderDataService: региональная строка', () => {
    const allRegionsCases: Array<[string, () => ComplectDto[]]> = [
        ['корень reg несёт фразу', withRootAllRegions],
        ['корня нет, пришёл блок all_regions', withAllRegionsBlock],
    ];

    describe.each(allRegionsCases)('все регионы: %s', (_name, build) => {
        it('по группам: строка с фразой в названии стоит после первого блока, описаний нет', async () => {
            const { service } = createService();

            expect(await service.getInfoblocksByGroupsData(build())).toEqual([
                {
                    groupsName: 'Нормативно-правовые акты',
                    infoblocks: [
                        catalogRow('rus'),
                        ALL_REGIONS_ROW,
                        catalogRow('npa2'),
                    ],
                },
                {
                    groupsName: 'Консультационные материалы',
                    infoblocks: [catalogRow('cons1')],
                },
            ]);
        });

        it('списком и в две колонки: фраза и в name, и в infoblock, по одному разу', async () => {
            const { service } = createService();
            const complect = build();

            expect(await service.getSimpleInfoblocksData(complect)).toEqual([
                catalogRow('rus'),
                ALL_REGIONS_ROW,
                catalogRow('npa2'),
                catalogRow('cons1'),
            ]);
            expect(
                await service.getSimpleByColumnsQuantityData(complect, 2),
            ).toEqual([
                [catalogRow('rus'), ALL_REGIONS_ROW],
                [catalogRow('npa2'), catalogRow('cons1')],
            ]);
        });

        it('по типам групп: строка в FreeBlocks, в НПА региональных блоков нет', async () => {
            const { service } = createService();
            const separated = await service.getGroupsSeparatedData(build());

            expect(separated.FreeBlocks).toEqual([ALL_REGIONS_ROW]);
            expect(separated.NPA).toEqual([
                catalogRow('rus'),
                catalogRow('npa2'),
            ]);
            expect(separated.Comments).toEqual([catalogRow('cons1')]);
        });

        it('общего названия и повтора фразы в описаниях нет нигде', async () => {
            const { service } = createService();
            const rows = await allRows(service, build());

            expect(rows.map(row => row.name)).not.toContain(GENERIC);
            for (const row of rows) {
                expect([
                    row.smallDescription,
                    row.mediumDescription,
                    row.bigDescription,
                ]).not.toContain(ALL_REGIONS);
            }
        });

        it('региональный блок из каталога не запрашивается', async () => {
            const { service, infoblocks } = createService();
            await service.getInfoblocksByGroupsData(build());

            expect(infoblocks.getInfoblocksByCodse).toHaveBeenCalledTimes(1);
            expect(infoblocks.getInfoblocksByCodse).toHaveBeenCalledWith([
                'rus',
                'npa2',
                'cons1',
            ]);
        });
    });

    describe('остальные наполнения печатаются как раньше', () => {
        it('один регион в корне: общее название, законодательство региона в infoblock и описаниях', async () => {
            const { service } = createService();
            const complect = complectWith(root(STAV));

            expect(await service.getInfoblocksByGroupsData(complect)).toEqual([
                {
                    groupsName: 'Нормативно-правовые акты',
                    infoblocks: [
                        catalogRow('rus'),
                        listRow(STAV),
                        catalogRow('npa2'),
                    ],
                },
                {
                    groupsName: 'Консультационные материалы',
                    infoblocks: [catalogRow('cons1')],
                },
            ]);
            expect(
                (await service.getGroupsSeparatedData(complect)).FreeBlocks,
            ).toEqual([listRow(STAV)]);
        });

        it('несколько регионов: одна строка с перечнем, корень в перечне последним', async () => {
            const { service } = createService();
            const complect = complectWith(
                root(STAV),
                region('msk', 'Москва', MSK),
                region('spb', 'Санкт-Петербург', SPB),
            );
            const row = listRow(`${MSK}, ${SPB}, ${STAV}`);

            expect(await service.getSimpleInfoblocksData(complect)).toEqual([
                catalogRow('rus'),
                row,
                catalogRow('npa2'),
                catalogRow('cons1'),
            ]);
            expect(
                (await service.getGroupsSeparatedData(complect)).FreeBlocks,
            ).toEqual([row]);
        });

        it('регионов нет: региональной строки нет', async () => {
            const { service } = createService();
            const complect = complectWith();

            expect(await service.getSimpleInfoblocksData(complect)).toEqual([
                catalogRow('rus'),
                catalogRow('npa2'),
                catalogRow('cons1'),
            ]);
            expect(
                (await service.getGroupsSeparatedData(complect)).FreeBlocks,
            ).toEqual([]);
        });
    });

    describe('блок каталога с общим названием под своим кодом', () => {
        // региональные блоки наполнения до этой ветки не доходят: проверяется
        // сам блок каталога, у которого название совпало с общим
        const catalog = [entity('regx', { name: GENERIC })];
        const complect = [npa(block('rus'), block('regx'))];

        it('по группам: в infoblock идёт краткое описание, название остаётся', async () => {
            const { service } = createService(catalog);
            const [group] = await service.getInfoblocksByGroupsData(complect);

            expect(group.infoblocks).toEqual([
                catalogRow('rus'),
                {
                    ...catalogRow('regx'),
                    name: GENERIC,
                    infoblock: 'Кратко regx',
                },
            ]);
        });

        it('по типам групп: то же самое', async () => {
            const { service } = createService(catalog);
            const separated = await service.getGroupsSeparatedData(complect);

            expect(separated.NPA).toEqual([
                catalogRow('rus'),
                {
                    ...catalogRow('regx'),
                    name: GENERIC,
                    infoblock: 'Кратко regx',
                },
            ]);
        });

        it('краткого описания нет: в infoblock пусто', async () => {
            const { service } = createService([
                entity('regx', { name: GENERIC, shortDescription: null }),
            ]);
            const [group] = await service.getInfoblocksByGroupsData(complect);

            expect(group.infoblocks[1].infoblock).toBe('');
        });
    });
});

/**
 * Таблица сравнения берёт названия теми же правилами, что и наполнение:
 * менеджер видит в таблице и в описании под ней одно и то же название.
 */
describe('InfoblocksRenderDataService: сравнение двух наполнений', () => {
    const lt = (...value: ComplectInfoblockValueDto[]): ComplectDto => ({
        groupsName: 'Legal Tech',
        type: INFOBLOCK_GROUP_TYPE.LT,
        value,
    });

    it('названия из каталога, региональные строки из законодательства региона', async () => {
        const { service } = createService();
        const sections = await service.getComparisonSections(
            complectWith(root(STAV), region('msk', 'Москва', MSK)),
            complectWith(root(MSK)),
        );

        expect(sections).toEqual([
            {
                name: 'Нормативно-правовые акты',
                rows: [
                    { left: 'Блок rus', right: 'Блок rus' },
                    { left: MSK, right: MSK },
                    { left: 'Блок npa2', right: 'Блок npa2' },
                    { left: STAV, right: null },
                ],
            },
            {
                name: 'Консультационные материалы',
                rows: [{ left: 'Блок cons1', right: 'Блок cons1' }],
            },
        ]);
    });

    it('подпись блока заменяет название из каталога, у каждой стороны своя', async () => {
        const { service } = createService();
        const [section] = await service.getComparisonSections(
            [lt(block('iskra', { subtitle: 'Искра (20 запросов)' }))],
            [lt(block('iskra', { subtitle: 'Искра (50 запросов)' }))],
        );

        expect(section.rows).toEqual([
            { left: 'Искра (20 запросов)', right: 'Искра (50 запросов)' },
        ]);
    });

    it('блока нет в каталоге — печатается название строки', async () => {
        const infoblocks = {
            getInfoblocksByCodse: jest.fn().mockResolvedValue([]),
        };
        const service = new InfoblocksRenderDataService(infoblocks as never);
        const [section] = await service.getComparisonSections(
            [lt(block('unknown', { title: 'Услуга вне каталога' }))],
            [lt(block('unknown', { title: 'Услуга вне каталога' }))],
        );

        expect(section.rows).toEqual([
            { left: 'Услуга вне каталога', right: 'Услуга вне каталога' },
        ]);
    });

    it('все регионы у одной стороны: фраза напротив перечня другой, региональных блоков каталога не запрашивает', async () => {
        const { service, infoblocks } = createService();
        const [npaSection] = await service.getComparisonSections(
            withRootAllRegions(),
            complectWith(root(STAV)),
        );

        expect(npaSection.rows).toEqual([
            { left: 'Блок rus', right: 'Блок rus' },
            { left: ALL_REGIONS, right: STAV },
            { left: 'Блок npa2', right: 'Блок npa2' },
        ]);
        expect(infoblocks.getInfoblocksByCodse).toHaveBeenCalledTimes(2);
        for (const [codes] of infoblocks.getInfoblocksByCodse.mock.calls) {
            expect(codes).toEqual(['rus', 'npa2', 'cons1']);
        }
    });
});
