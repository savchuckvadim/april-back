import { UserInputException } from '@lib/core/filters/user-input.exception';
import type { DocumentVariantDto } from '@app/konstructor/document-generate/dto/document-variant/document-variant.dto';
import { ClientTypeEnum } from '@app/konstructor/document-generate/type/client.type';
import {
    CONTRACT_CODE,
    CONTRACT_LTYPE,
} from '@app/konstructor/document-generate/type/contract.type';
import {
    assertVariantsFitOneContract,
    contractTitle,
    mergedVariantsTotal,
    multiSpecificationVariants,
    variantTermMonths,
} from '../lib/contract-variants.util';
import {
    JURIST,
    OFFICE,
    proximaSupply,
    variantOf,
    type GarantContent,
} from './fixtures/contract-request.fixture';

/** Договор услуг коммерческой организации: срок задаёт количество товара. */
const SERVICE = {
    clientType: ClientTypeEnum.ORG,
    contractType: CONTRACT_LTYPE.SERVICE,
};
const LICENCE = { ...SERVICE, contractType: CONTRACT_LTYPE.LIC };

/** Вариант на годовых лицензиях: `count` штук по цене `monthPrice` за штуку. */
const licenceVariant = (
    title: string,
    content: GarantContent,
    count: number,
): DocumentVariantDto => {
    const variant = variantOf(title, [content], { months: count });
    const contract = {
        ...variant.contract,
        code: CONTRACT_CODE.LIC12,
        aprilName: 'Лицензионный год',
    };
    const { total } = variant;
    return {
        ...variant,
        contract,
        total: {
            ...total,
            product: { ...total.product, contractCoefficient: 12, contract },
        },
    };
};

describe('multiSpecificationVariants', () => {
    it('режим начинается с двух вариантов', () => {
        const one = variantOf('Один', [OFFICE]);
        const two = variantOf('Два', [JURIST]);

        expect(multiSpecificationVariants(undefined)).toBeNull();
        expect(multiSpecificationVariants(null)).toBeNull();
        expect(multiSpecificationVariants([])).toBeNull();
        expect(multiSpecificationVariants([one])).toBeNull();
        expect(multiSpecificationVariants([one, two])).toEqual([one, two]);
    });
});

describe('variantTermMonths', () => {
    it('срок — количество итоговой строки на месяцев в единице', () => {
        const variant = variantOf('12 месяцев', [OFFICE]);
        expect(variantTermMonths(variant.total)).toBe(12);

        const halfYear = variantOf('6 месяцев', [OFFICE], { months: 6 });
        expect(variantTermMonths(halfYear.total)).toBe(6);
    });

    it('год одной единицей и 12 месяцев — один срок', () => {
        const months = variantOf('Месяцами', [OFFICE]);
        const year = variantOf('Годом', [OFFICE], { months: 1 });
        year.total.product.contractCoefficient = 12;

        expect(variantTermMonths(year.total)).toBe(
            variantTermMonths(months.total),
        );
    });

    it('несколько лицензий на год действуют одновременно: срок остаётся год', () => {
        const terms = [1, 3].map(count =>
            variantTermMonths(licenceVariant('Офис', OFFICE, count).total),
        );
        expect(terms).toEqual([12, 12]);
    });
});

describe('contractTitle', () => {
    it('общий договор назван по товарам всех вариантов, повторы один раз', () => {
        const both = variantOf('Офис + Юрист', [OFFICE, JURIST]);
        const jurist = variantOf('Юрист', [JURIST]);

        expect(contractTitle(both.total, [both, jurist])).toBe(
            `${OFFICE.title} + ${JURIST.title}`,
        );
        expect(contractTitle(jurist.total, [jurist, both])).toBe(
            `${JURIST.title} + ${OFFICE.title}`,
        );
    });

    it('один набор — его короткое имя', () => {
        const both = variantOf('Офис + Юрист', [OFFICE, JURIST]);
        both.total.shortName = 'Офис + Юрист';

        expect(contractTitle(both.total, null)).toBe('Офис + Юрист');
    });
});

describe('assertVariantsFitOneContract', () => {
    const base = variantOf('Офис', [OFFICE]);

    it('одинаковые вид договора, срок и вид поставки — допустимо', () => {
        expect(() =>
            assertVariantsFitOneContract(
                [
                    base,
                    variantOf('Юрист', [JURIST]),
                    variantOf('Офис + Юрист', [OFFICE, JURIST]),
                ],
                SERVICE,
            ),
        ).not.toThrow();
    });

    it('одна и три лицензии на год — допустимо: срок у них один', () => {
        expect(() =>
            assertVariantsFitOneContract(
                [
                    licenceVariant('Офис', OFFICE, 1),
                    licenceVariant('Юрист', JURIST, 3),
                ],
                LICENCE,
            ),
        ).not.toThrow();
    });

    it('бюджетник на договоре услуг: с датами договора количество может быть разным, без них нет', () => {
        const run = (contractMonths?: number) => () =>
            assertVariantsFitOneContract(
                [base, variantOf('Юрист', [JURIST], { months: 1 })],
                {
                    ...SERVICE,
                    clientType: ClientTypeEnum.ORG_STATE,
                    contractMonths,
                },
            );

        expect(run(12)).not.toThrow();
        expect(run()).toThrow(/срок.*12 и 1 мес\./);
    });

    it('разный вид договора — 400 с названиями вариантов и договоров', () => {
        const service = variantOf('Офис', [OFFICE]);
        service.contract = {
            ...service.contract,
            code: CONTRACT_CODE.INTERNET,
        };
        const run = () =>
            assertVariantsFitOneContract(
                [service, licenceVariant('Юрист', JURIST, 1)],
                SERVICE,
            );

        expect(run).toThrow(UserInputException);
        expect(run).toThrow(
            /«Офис».*«Юрист».*вид договора.*Договор услуг и Лицензионный год/,
        );
    });

    it('разный срок — 400 с названиями вариантов и сроками по-русски', () => {
        const run = () =>
            assertVariantsFitOneContract(
                [base, variantOf('Юрист на полгода', [JURIST], { months: 6 })],
                SERVICE,
            );

        expect(run).toThrow(UserInputException);
        expect(run).toThrow(/«Офис».*«Юрист на полгода».*срок.*12 и 6 мес\./);
    });

    it('разный вид поставки — 400 с названиями вариантов и видами по-русски', () => {
        const run = () =>
            assertVariantsFitOneContract(
                [
                    base,
                    variantOf('Юрист на флэшке', [JURIST], {
                        supply: proximaSupply(),
                    }),
                ],
                SERVICE,
            );

        expect(run).toThrow(UserInputException);
        expect(run).toThrow(
            /«Офис».*«Юрист на флэшке».*вид поставки.*интернет и проксима/,
        );
    });

    it('вариант без названия назван по номеру', () => {
        const untitled = variantOf('', [JURIST], { months: 6 });

        expect(() =>
            assertVariantsFitOneContract([base, untitled], SERVICE),
        ).toThrow(/«Вариант 2»/);
    });
});

describe('mergedVariantsTotal', () => {
    it('суммы вариантов складываются, срок и поставка остаются от первого', () => {
        const first = variantOf('Офис', [OFFICE]);
        const second = variantOf('Юрист', [JURIST]);

        const merged = mergedVariantsTotal([first, second]);

        expect(merged.price.sum).toBe(
            first.total.price.sum + second.total.price.sum,
        );
        expect(merged.price.quantity).toBe(first.total.price.quantity);
    });

    it('лицензий у вариантов разное число: итог одной единицей по общей цене', () => {
        const one = licenceVariant('Офис', OFFICE, 1);
        const three = licenceVariant('Юрист', JURIST, 3);
        const sum = OFFICE.monthPrice + JURIST.monthPrice * 3;

        expect(mergedVariantsTotal([one, three]).price).toMatchObject({
            quantity: 1,
            current: sum,
            sum,
        });
    });

    it('лицензий поровну: количество и цена штуки остаются', () => {
        const merged = mergedVariantsTotal([
            licenceVariant('Офис', OFFICE, 2),
            licenceVariant('Юрист', JURIST, 2),
        ]);

        expect(merged.price).toMatchObject({
            quantity: 2,
            current: OFFICE.monthPrice + JURIST.monthPrice,
            sum: (OFFICE.monthPrice + JURIST.monthPrice) * 2,
        });
    });
});
