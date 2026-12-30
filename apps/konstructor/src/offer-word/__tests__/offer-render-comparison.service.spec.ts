import { InfoblockEntity } from '@lib/garant/infoblock';
import {
    ComplectDto,
    OfferComparisonSideDto,
    ProductRowDto,
} from '@app/konstructor/document-generate';
import { INFOBLOCK_GROUP_TYPE } from '@app/konstructor/document-generate/dto/complect/complect.type';
import { InfoblocksRenderDataService } from '@app/konstructor/document-generate/infoblocks/infoblock-render-data.service';
import { CONTRACT_CODE } from '@app/konstructor/document-generate/type/contract.type';
import { OfferWordByTemplateGenerateDto } from '../dto/offer-word-generate-request.dto';
import { toComparisonRenderData } from '../lib/comparison-render-data.util';
import { OfferRenderInfoblocksService } from '../services/render-data-services/offer-render-infoblocks.service';

/**
 * Данные таблицы сравнения для шаблонов Word и PDF: `ComplectsComparison`
 * появляется только по запросу с двумя сторонами, без него данные прежние.
 */
const infoblock = (code: string): InfoblockEntity =>
    Object.assign(new InfoblockEntity(), { code, name: `Блок ${code}` });

const group = (
    type: INFOBLOCK_GROUP_TYPE,
    groupsName: string,
    codes: string[],
): ComplectDto => ({
    groupsName,
    type,
    value: codes.map(code => ({ code, name: code, checked: true, weight: 1 })),
});

const office = [
    group(INFOBLOCK_GROUP_TYPE.NPA, 'Нормативно-правовые акты', ['npa1']),
    group(INFOBLOCK_GROUP_TYPE.CONS, 'Комментарии', ['cons1', 'cons2']),
];
const lawyer = [
    group(INFOBLOCK_GROUP_TYPE.NPA, 'Нормативно-правовые акты', ['npa1']),
    group(INFOBLOCK_GROUP_TYPE.CONS, 'Комментарии', ['cons2', 'cons3']),
];

const side = (
    title: string,
    complect: ComplectDto[],
    over: Partial<OfferComparisonSideDto> = {},
): OfferComparisonSideDto =>
    Object.assign(new OfferComparisonSideDto(), { title, complect, ...over });

/** Итог набора: сумма, количество и вид договора — остальное таблице не нужно */
const total = (
    sum: number,
    quantity: number,
    contractCoefficient = 1,
    code: CONTRACT_CODE = CONTRACT_CODE.INTERNET,
): ProductRowDto =>
    Object.assign(new ProductRowDto(), {
        price: { sum, quantity },
        product: { contractCoefficient, contract: { code } },
    });

const createService = () => {
    const infoblocks = {
        getInfoblocksByCodse: jest.fn((codes: string[]) =>
            Promise.resolve(codes.map(infoblock)),
        ),
    };
    return new OfferRenderInfoblocksService(
        new InfoblocksRenderDataService(infoblocks as never),
    );
};

const input = (
    complectsComparison?: OfferComparisonSideDto[],
): OfferWordByTemplateGenerateDto =>
    Object.assign(new OfferWordByTemplateGenerateDto(), {
        complect: office,
        ...(complectsComparison ? { complectsComparison } : {}),
    });

describe('OfferRenderInfoblocksService: таблица сравнения двух наполнений', () => {
    it('без поля в запросе данные прежние: ComplectsComparison нет', async () => {
        const data = await createService().renderInfoblocks(input());

        expect(data).not.toHaveProperty('ComplectsComparison');
        expect(data.simpleInfoblocks).toHaveLength(3);
    });

    it('шапка из запроса, строки с метками для Word-шаблона, основное наполнение не меняется', async () => {
        const plain = await createService().renderInfoblocks(input());
        const { ComplectsComparison, ...rest } =
            await createService().renderInfoblocks(
                input([
                    side(' ГАРАНТ-Офис ', office, {
                        supplyName: 'Интернет 1 ОД',
                        total: total(84000, 12),
                    }),
                    side('ГАРАНТ-Юрист', lawyer, { total: total(46500.5, 6) }),
                ]),
            );

        expect(rest).toEqual(plain);
        expect(ComplectsComparison).toEqual({
            Left: {
                ComplectTitle: 'ГАРАНТ-Офис',
                ComplectSupplyName: 'Интернет 1 ОД',
                ComplectSum: '84000.00',
                ComplectTerm: '12 месяцев',
            },
            Right: {
                ComplectTitle: 'ГАРАНТ-Юрист',
                ComplectSupplyName: '',
                ComplectSum: '46500.50',
                ComplectTerm: '6 месяцев',
            },
            ComparisonGroups: [
                {
                    ComparisonGroupName: 'Нормативно-правовые акты',
                    ComparisonRows: [
                        {
                            LeftName: 'Блок npa1',
                            RightName: 'Блок npa1',
                            IsBoth: true,
                            IsLeftOnly: false,
                            IsRightOnly: false,
                        },
                    ],
                },
                {
                    ComparisonGroupName: 'Комментарии',
                    ComparisonRows: [
                        {
                            LeftName: 'Блок cons2',
                            RightName: 'Блок cons2',
                            IsBoth: true,
                            IsLeftOnly: false,
                            IsRightOnly: false,
                        },
                        {
                            LeftName: 'Блок cons1',
                            RightName: '',
                            IsBoth: false,
                            IsLeftOnly: true,
                            IsRightOnly: false,
                        },
                        {
                            LeftName: '',
                            RightName: 'Блок cons3',
                            IsBoth: false,
                            IsLeftOnly: false,
                            IsRightOnly: true,
                        },
                    ],
                },
            ],
        });
    });

    it('у обеих сторон наполнения нет — таблицы нет', async () => {
        const data = await createService().renderInfoblocks(
            input([side('ГАРАНТ-Офис', []), side('ГАРАНТ-Юрист', [])]),
        );

        expect(data).not.toHaveProperty('ComplectsComparison');
    });
});

describe('toComparisonRenderData: шапка и строка «Стоимость»', () => {
    it('без итога суммы и срока нет, пустое название заменяет номер комплекта', () => {
        const { Left, Right } = toComparisonRenderData(
            side('  ', office),
            side('', lawyer),
            [],
        );

        expect(Left).toEqual({
            ComplectTitle: 'Комплект 1',
            ComplectSupplyName: '',
            ComplectSum: '',
            ComplectTerm: '',
        });
        expect(Right.ComplectTitle).toBe('Комплект 2');
    });

    it.each([
        ['абонемент на полгода, два подряд', total(100, 2, 6), '12 месяцев'],
        [
            'четыре лицензии на два года действуют одновременно',
            total(100, 4, 24, CONTRACT_CODE.LIC24),
            '24 месяца',
        ],
        ['один месяц', total(100, 1), '1 месяц'],
        ['количества нет', total(100, 0), ''],
    ])('срок суммы — %s', (_case, row, term) => {
        const { Left } = toComparisonRenderData(
            side('ГАРАНТ-Офис', office, { total: row }),
            side('ГАРАНТ-Юрист', lawyer),
            [],
        );

        expect(Left.ComplectTerm).toBe(term);
        expect(Left.ComplectSum).toBe('100.00');
    });
});
