jest.mock('@react-pdf/renderer', () =>
    jest
        .requireActual<
            typeof import('./helpers/react-pdf.mock')
        >('./helpers/react-pdf.mock')
        .createReactPdfMock(),
);

import { InfoblockEntity } from '@lib/garant/infoblock';
import { ComplectDto } from '@app/konstructor/document-generate';
import { INFOBLOCK_GROUP_TYPE } from '@app/konstructor/document-generate/dto/complect/complect.type';
import {
    IInfblockGroupsRenderData,
    InfoblocksRenderDataService,
} from '@app/konstructor/document-generate/infoblocks/infoblock-render-data.service';
import {
    DocumentFieldDescriptionMode,
    DocumentFieldViewMode,
} from '../model/offer-document-settings.type';
import { OFFER_PDF_DEFAULT_SETTINGS } from '../model/offer-pdf-settings';
import { OFFER_PDF_TEMPLATES } from '../templates/offer-pdf-template.registry';
import {
    createOfferPdfModelFixture,
    createOfferRenderDataFixture,
} from './fixtures/offer-pdf-model.fixture';
import { collectTexts } from './helpers/react-pdf.mock';

/**
 * «Гарант-Максимум. Вся Россия» в PDF-КП: региональная строка наполнения
 * называется «Законодательство всех регионов России» и печатается один раз.
 * Все стили печатают наполнение общим набором (kit/infoblocks): название
 * блока и, при любом режиме описаний, кроме «нет», его описание — в таблице
 * соседней ячейкой, в списке строкой ниже. Данные наполнения собраны боевым
 * сервисом из блоков в форме фронта, каталог подменён.
 */
const ALL_REGIONS = 'Законодательство всех регионов России';
const GENERIC = 'Региональное законодательство';
const STAV = 'Законодательство Ставропольского края';
const MSK = 'Законодательство Москвы';

type Block = ComplectDto['value'][number];

const catalogBlock = (code: string): Block => ({
    code,
    name: code,
    checked: true,
    weight: 1,
});

const complectWith = (...regions: Block[]): ComplectDto[] => [
    {
        groupsName: 'Нормативно-правовые акты',
        type: INFOBLOCK_GROUP_TYPE.NPA,
        value: [catalogBlock('rus'), ...regions, catalogBlock('npa2')],
    },
    {
        groupsName: 'Комментарии',
        type: INFOBLOCK_GROUP_TYPE.CONS,
        value: [catalogBlock('cons1')],
    },
];

/** Все регионы при корне reg: фраза стоит в name и title корня */
const rootAllRegions = complectWith({
    code: 'reg',
    name: ALL_REGIONS,
    title: ALL_REGIONS,
    checked: true,
    weight: 0.5,
});

/** Все регионы без корня: один блок isRegion с кодом all_regions */
const allRegionsBlock = complectWith({
    code: 'all_regions',
    name: ALL_REGIONS,
    title: ALL_REGIONS,
    description: ALL_REGIONS,
    checked: true,
    weight: 0.5,
    isRegion: true,
});

/** Два региона: корень несёт первый, второй идёт блоком isRegion */
const twoRegions = complectWith(
    { code: 'reg', name: GENERIC, title: STAV, checked: true, weight: 0.5 },
    {
        code: 'msk',
        name: 'Москва',
        title: MSK,
        description: MSK,
        checked: true,
        weight: 0.5,
        isRegion: true,
    },
);

const groupsOf = (
    complect: ComplectDto[],
): Promise<IInfblockGroupsRenderData[]> => {
    const catalog = {
        getInfoblocksByCodse: (codes: string[]) =>
            Promise.resolve(
                codes.map(code =>
                    Object.assign(new InfoblockEntity(), {
                        code,
                        name: `Блок ${code}`,
                        shortDescription: `Кратко ${code}`,
                        descriptionForSale: `Средне ${code}`,
                        description: `Много ${code}`,
                    }),
                ),
            ),
    };
    return new InfoblocksRenderDataService(
        catalog as never,
    ).getInfoblocksByGroupsData(complect);
};

const count = (text: string, phrase: string): number =>
    text.split(phrase).length - 1;

const VIEW_MODES = [
    DocumentFieldViewMode.LIST,
    DocumentFieldViewMode.TABLE,
    DocumentFieldViewMode.TABLE_WITH_GROUP,
];
const DESCRIPTION_MODES = [
    DocumentFieldDescriptionMode.NO,
    DocumentFieldDescriptionMode.SMALL,
    DocumentFieldDescriptionMode.MEDIUM,
    DocumentFieldDescriptionMode.BIG,
];
const SETTINGS_CASES = VIEW_MODES.flatMap(viewMode =>
    DESCRIPTION_MODES.map(descriptionMode => ({ viewMode, descriptionMode })),
);

describe.each(OFFER_PDF_TEMPLATES.map(template => ({ template })))(
    'PDF-КП «$template.name»: все регионы в наполнении',
    ({ template }) => {
        const renderText = (
            groups: IInfblockGroupsRenderData[],
            settings: (typeof SETTINGS_CASES)[number],
        ): string =>
            collectTexts(
                template.render(
                    createOfferPdfModelFixture({
                        templateCode: template.code,
                        settings: {
                            ...OFFER_PDF_DEFAULT_SETTINGS,
                            ...settings,
                        },
                        data: createOfferRenderDataFixture({
                            infoblocksByGroups: groups,
                        }),
                    }),
                ),
            ).join('\n');

        const allRegionsCases: Array<[string, ComplectDto[]]> = [
            ['корень reg несёт фразу', rootAllRegions],
            ['корня нет, пришёл блок all_regions', allRegionsBlock],
        ];

        describe.each(allRegionsCases)('%s', (_name, complect) => {
            it.each(SETTINGS_CASES)(
                'вид $viewMode, описания $descriptionMode: строка названа фразой и напечатана один раз',
                async settings => {
                    const text = renderText(await groupsOf(complect), settings);

                    expect(count(text, ALL_REGIONS)).toBe(1);
                    expect(text).not.toContain(GENERIC);
                    // соседние блоки на месте
                    expect(text).toContain('Блок rus');
                    expect(text).toContain('Блок npa2');
                },
            );
        });

        it.each(SETTINGS_CASES)(
            'вид $viewMode, описания $descriptionMode: обычные регионы печатаются как раньше',
            async settings => {
                const text = renderText(await groupsOf(twoRegions), settings);
                const withDescription =
                    settings.descriptionMode !==
                    DocumentFieldDescriptionMode.NO;

                expect(count(text, GENERIC)).toBe(1);
                expect(count(text, `${MSK}, ${STAV}`)).toBe(
                    withDescription ? 1 : 0,
                );
                expect(text).not.toContain(ALL_REGIONS);
            },
        );
    },
);
