import { BadRequestException } from '@nestjs/common';
import {
    assertVariantsFitOneContract,
    mergedVariantsTotal,
    multiSpecificationVariants,
    variantTermMonths,
} from '../lib/contract-variants.util';
import {
    JURIST,
    OFFICE,
    proximaSupply,
    variantOf,
} from './fixtures/contract-request.fixture';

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
});

describe('assertVariantsFitOneContract', () => {
    const base = variantOf('Офис', [OFFICE]);

    it('одинаковые срок и вид поставки — допустимо', () => {
        expect(() =>
            assertVariantsFitOneContract([
                base,
                variantOf('Юрист', [JURIST]),
                variantOf('Офис + Юрист', [OFFICE, JURIST]),
            ]),
        ).not.toThrow();
    });

    it('разный срок — 400 с названиями вариантов и сроками по-русски', () => {
        const run = () =>
            assertVariantsFitOneContract([
                base,
                variantOf('Юрист на полгода', [JURIST], { months: 6 }),
            ]);

        expect(run).toThrow(BadRequestException);
        expect(run).toThrow(/«Офис».*«Юрист на полгода».*срок.*12 и 6 мес\./);
    });

    it('разный вид поставки — 400 с названиями вариантов и видами по-русски', () => {
        const run = () =>
            assertVariantsFitOneContract([
                base,
                variantOf('Юрист на флэшке', [JURIST], {
                    supply: proximaSupply(),
                }),
            ]);

        expect(run).toThrow(BadRequestException);
        expect(run).toThrow(
            /«Офис».*«Юрист на флэшке».*вид поставки.*интернет и проксима/,
        );
    });

    it('вариант без названия назван по номеру', () => {
        const untitled = variantOf('', [JURIST], { months: 6 });

        expect(() => assertVariantsFitOneContract([base, untitled])).toThrow(
            /«Вариант 2»/,
        );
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
});
