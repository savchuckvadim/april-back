import { ProductRowDto } from '../../dto/product-row/product-row.dto';
import { formatRuble } from '../../lib/rubles.util';
import { taxIncludedIn } from '../../lib/tax.util';
import { ClientTypeEnum } from '../../type/client.type';
import { CONTRACT_CODE, CONTRACT_LTYPE } from '../../type/contract.type';
import { DocumentTotalRowService } from '../total-row.service';

/** Итоговая строка набора: цена единицы, количество, месяцев в единице. */
const total = (
    current: number,
    quantity: number,
    contractCoefficient: number,
    measure: string,
): ProductRowDto =>
    ({
        name: 'Гарант-Офис',
        price: {
            current,
            quantity,
            sum: current * quantity,
            measure: { name: measure },
            discount: { precent: 1 },
        },
        product: { contractCoefficient },
    }) as unknown as ProductRowDto;

/** Та же строка с видом договора: по его коду лицензия отличается от абонемента. */
const totalOf = (
    code: CONTRACT_CODE,
    quantity: number,
    contractCoefficient: number,
): ProductRowDto => {
    const row = total(49122, quantity, contractCoefficient, 'шт.');
    return {
        ...row,
        product: { ...row.product, contract: { code } },
    } as unknown as ProductRowDto;
};

/** Договор услуг: 8187 ₽ в месяц, 4 месяца по количеству товара */
const service4 = total(8187, 4, 1, 'мес.');
/** Пример договора бюджетника: сумма за месяц из «Гл. Бухгалтер + Правовой консалтинг + СТАР-16» */
const example = (quantity: number): ProductRowDto =>
    total(56486.66, quantity, 1, 'мес.');
/** Лицензия на 6 месяцев, одна штука */
const lic6 = total(49122, 1, 6, 'лиц. 6 мес.');
/** Абонемент на 12 месяцев, одна штука */
const abon12 = total(90000, 1, 12, 'абон. 12 мес.');

const service = new DocumentTotalRowService();
const budget = (
    row: ProductRowDto,
    contractType: CONTRACT_LTYPE,
    contractMonths?: number | null,
    withTax = false,
) =>
    service.getContractData(row, ClientTypeEnum.ORG_STATE, withTax, {
        contractType,
        contractMonths,
    });

describe('DocumentTotalRowService.getContractData: общая сумма договора', () => {
    describe('бюджетник, договор услуг: сумма за месяц × месяцы действия', () => {
        it('пример договора: 56486.66 за месяц, 12 месяцев — 677839.92', () => {
            const data = budget(example(1), CONTRACT_LTYPE.SERVICE, 12);

            expect(data.contract_total_sum).toBe('677839.92');
            expect(data.contract_total_sum_string).toBe(
                '(Шестьсот семьдесят семь тысяч восемьсот тридцать девять рублей 92 копейки)',
            );
        });

        it('количество товара в строках игнорируется', () => {
            const sums = [1, 4, 12, 24].map(
                quantity =>
                    budget(example(quantity), CONTRACT_LTYPE.SERVICE, 12)
                        .contract_total_sum,
            );

            expect(new Set(sums)).toEqual(new Set(['677839.92']));
        });

        it('помесячная сумма спецификации остаётся помесячной', () => {
            const before = service.getContractData(
                example(4),
                ClientTypeEnum.ORG_STATE,
                false,
            );
            const after = budget(example(4), CONTRACT_LTYPE.SERVICE, 12);

            expect(after.total_month_sum).toBe('56486.66');
            expect(after.total_month_sum_string).toBe(
                '(Пятьдесят шесть тысяч четыреста восемьдесят шесть рублей 66 копеек)',
            );
            expect(after.total_month_sum).toBe(before.total_month_sum);
            expect(after.total_month_sum_string).toBe(
                before.total_month_sum_string,
            );
            // общая и помесячная — разные значения
            expect(after.contract_total_sum).not.toBe(after.total_month_sum);
        });

        it('аванса нет: «предоплата» — одна единица за месяц', () => {
            const data = budget(example(4), CONTRACT_LTYPE.SERVICE, 12);

            expect(data.total_prepayment_quantity).toBe(1);
            expect(data.total_prepayment_quantity_string).toBe('1 месяц');
            expect(data.total_prepayment_sum).toBe('56486.66');
        });

        it('число месяцев договора отдаётся новыми метками contract_months(_string)', () => {
            const twelve = budget(service4, CONTRACT_LTYPE.SERVICE, 12);
            expect(twelve.contract_months).toBe(12);
            expect(twelve.contract_months_string).toBe('двенадцать месяцев');

            const one = budget(service4, CONTRACT_LTYPE.SERVICE, 1);
            expect(one.contract_months).toBe(1);
            expect(one.contract_months_string).toBe('один месяц');
            expect(one.contract_total_sum).toBe('8187.00');

            const three = budget(service4, CONTRACT_LTYPE.SERVICE, 3);
            expect(three.contract_months_string).toBe('три месяца');
            expect(three.contract_total_sum).toBe('24561.00');

            expect(
                budget(service4, CONTRACT_LTYPE.SERVICE, 24)
                    .contract_months_string,
            ).toBe('двадцать четыре месяца');
        });

        it('количество и строки количества остаются по товару: их печатает спецификация', () => {
            const data = budget(service4, CONTRACT_LTYPE.SERVICE, 12);

            expect(data.total_month_quantity).toBe(4);
            expect(data.total_month_quantity_string).toBe('4 месяца');
            expect(data.total_product_quantity).toBe(4);
            expect(data.total_product_quantity_string).toBe('4 месяца');
            expect(data.total_measure).toBe('мес.');
            // бюджетник без аванса: одна единица
            expect(data.total_prepayment_quantity).toBe(1);
            expect(data.total_prepayment_quantity_string).toBe('1 месяц');
        });

        it('нет contractMonths: contract_months — срок по товару', () => {
            const data = budget(service4, CONTRACT_LTYPE.SERVICE);

            expect(data.contract_months).toBe(4);
            expect(data.contract_months_string).toBe('четыре месяца');
        });

        it('копейки: сумма округляется до копеек', () => {
            expect(
                budget(total(19.99, 1, 1, 'мес.'), CONTRACT_LTYPE.SERVICE, 3)
                    .contract_total_sum,
            ).toBe('59.97');
            expect(
                budget(total(33333.33, 1, 1, 'мес.'), CONTRACT_LTYPE.SERVICE, 3)
                    .contract_total_sum,
            ).toBe('99999.99');
            expect(
                budget(total(8187.33, 1, 1, 'мес.'), CONTRACT_LTYPE.SERVICE, 7)
                    .contract_total_sum,
            ).toBe('57311.31');
            // цена с долями копейки сначала округляется так же, как печатается
            expect(
                budget(total(100.126, 1, 1, 'мес.'), CONTRACT_LTYPE.SERVICE, 3)
                    .contract_total_sum,
            ).toBe('300.39');
        });

        it('сумма прописью тем же хелпером, что и раньше', () => {
            const data = budget(service4, CONTRACT_LTYPE.SERVICE, 12);

            expect(data.contract_total_sum).toBe('98244.00');
            expect(data.contract_total_sum_string).toBe(
                `(${formatRuble(98244)})`,
            );
        });

        it('нет contractMonths: прежнее поведение — цена × количество', () => {
            for (const months of [undefined, null]) {
                const data = budget(service4, CONTRACT_LTYPE.SERVICE, months);
                expect(data.contract_total_sum).toBe('32748.00');
                expect(data.total_month_quantity_string).toBe('4 месяца');
            }
            // вызов без параметров вообще (старая сигнатура)
            const legacy = service.getContractData(
                service4,
                ClientTypeEnum.ORG_STATE,
                false,
            );
            expect(legacy.contract_total_sum).toBe('32748.00');
        });

        it('нецелое, ноль, минус и не число: считается как без contractMonths', () => {
            const invalid: unknown[] = [2.5, 0, -3, NaN, '12', Infinity];
            for (const months of invalid) {
                const data = budget(
                    service4,
                    CONTRACT_LTYPE.SERVICE,
                    months as number,
                );
                expect(data.contract_total_sum).toBe('32748.00');
            }
        });

        it('вид договора неизвестен: contractMonths не применяется', () => {
            const data = service.getContractData(
                service4,
                ClientTypeEnum.ORG_STATE,
                false,
                { contractMonths: 12 },
            );
            expect(data.contract_total_sum).toBe('32748.00');
        });

        it('НДС и скидка пересчитываются от новой суммы', () => {
            const data = budget(service4, CONTRACT_LTYPE.SERVICE, 12, true);

            expect(data.contract_total_sum).toBe('98244.00');
            expect(data.tax_sum).toBe('4678.29');
            expect(data.contract_total_sum_without_tax).toBe('93565.71');
        });
    });

    describe('лицензия и абонемент: сумма от срока самой лицензии (абонемента)', () => {
        it('бюджетник, лицензия: contractMonths не влияет, сумма — цена за срок лицензии', () => {
            const withMonths = budget(lic6, CONTRACT_LTYPE.LIC, 12);
            const without = budget(lic6, CONTRACT_LTYPE.LIC);

            expect(withMonths.contract_total_sum).toBe('49122.00');
            expect(without.contract_total_sum).toBe('49122.00');
            // срок — месяцы самой лицензии (количество × коэффициент), не даты договора
            expect(withMonths.total_month_quantity).toBe(6);
            expect(withMonths.total_month_quantity_string).toBe('6 месяцев');
            expect(withMonths.contract_months).toBe(6);
            expect(withMonths.contract_months_string).toBe('шесть месяцев');
        });

        it('бюджетник, абонемент: contractMonths не влияет', () => {
            const data = budget(abon12, CONTRACT_LTYPE.ABON, 3);

            expect(data.contract_total_sum).toBe('90000.00');
            expect(data.total_month_quantity).toBe(12);
            expect(data.total_month_quantity_string).toBe('12 месяцев');
        });

        it('ключ доступа: contractMonths не влияет', () => {
            const data = budget(abon12, CONTRACT_LTYPE.KEY, 3);

            expect(data.contract_total_sum).toBe('90000.00');
        });

        it('две лицензии: цена за срок × количество', () => {
            const data = budget(
                total(49122, 2, 6, 'лиц. 6 мес.'),
                CONTRACT_LTYPE.LIC,
                12,
            );

            expect(data.contract_total_sum).toBe('98244.00');
            expect(data.total_month_quantity).toBe(12);
        });

        it('две лицензии на год действуют одновременно: срок договора год', () => {
            const data = budget(
                totalOf(CONTRACT_CODE.LIC12, 2, 12),
                CONTRACT_LTYPE.LIC,
            );

            expect(data.contract_months).toBe(12);
            expect(data.contract_months_string).toBe('двенадцать месяцев');
            expect(data.contract_total_sum).toBe('98244.00');
        });

        it('два абонемента на полгода идут подряд: срок договора год', () => {
            const data = budget(
                totalOf(CONTRACT_CODE.ABON6, 2, 6),
                CONTRACT_LTYPE.ABON,
            );

            expect(data.contract_months).toBe(12);
        });

        it('помесячная лицензия: количество и есть месяцы', () => {
            const data = budget(
                totalOf(CONTRACT_CODE.LIC, 5, 1),
                CONTRACT_LTYPE.LIC,
            );

            expect(data.contract_months).toBe(5);
        });
    });

    describe('коммерческие и прочие клиенты: без изменений', () => {
        const commercial = [
            ClientTypeEnum.ORG,
            ClientTypeEnum.IP,
            ClientTypeEnum.FIZ,
            ClientTypeEnum.ADVOKAT,
        ];

        it.each(commercial)(
            '%s: аванс = сумма за месяц × месяцы по количеству товара',
            clientType => {
                const data = service.getContractData(
                    service4,
                    clientType,
                    false,
                    {
                        contractType: CONTRACT_LTYPE.SERVICE,
                        contractMonths: 12,
                    },
                );

                // 8187 × 4 месяца
                expect(data.total_prepayment_sum).toBe('32748.00');
                expect(data.total_prepayment_sum_string).toBe(
                    `(${formatRuble(32748)})`,
                );
                expect(data.total_prepayment_quantity).toBe(4);
                expect(data.total_prepayment_quantity_string).toBe('4 месяца');
                // сумма в месяц — за единицу
                expect(data.total_month_sum).toBe('8187.00');
                expect(data.total_month_sum_string).toBe(
                    `(${formatRuble(8187)})`,
                );
                // общая сумма договора и срок — как раньше, contractMonths не читается
                expect(data.contract_total_sum).toBe('32748.00');
                expect(data.total_month_quantity).toBe(4);
                expect(data.total_month_quantity_string).toBe('4 месяца');
            },
        );

        it('contractMonths не меняет ни одного поля итогов коммерческого клиента', () => {
            const without = service.getContractData(
                service4,
                ClientTypeEnum.ORG,
                true,
                { contractType: CONTRACT_LTYPE.SERVICE },
            );
            const withMonths = service.getContractData(
                service4,
                ClientTypeEnum.ORG,
                true,
                { contractType: CONTRACT_LTYPE.SERVICE, contractMonths: 12 },
            );

            expect(withMonths).toEqual(without);
        });

        it('коммерческая лицензия: аванс = цена за срок лицензии', () => {
            const data = service.getContractData(
                lic6,
                ClientTypeEnum.ORG,
                false,
                { contractType: CONTRACT_LTYPE.LIC, contractMonths: 12 },
            );

            expect(data.total_prepayment_sum).toBe('49122.00');
            expect(data.total_month_sum).toBe('49122.00');
            expect(data.contract_total_sum).toBe('49122.00');
        });
    });

    describe('бюджетник: contractMonths меняет только общую сумму договора и метки срока', () => {
        /** Ключи, значения которых различаются у двух наборов итогов. */
        const diffKeys = (a: object, b: object): string[] => {
            const left = a as Record<string, unknown>;
            const right = b as Record<string, unknown>;
            return Object.keys(left)
                .filter(
                    key =>
                        JSON.stringify(left[key]) !==
                        JSON.stringify(right[key]),
                )
                .sort();
        };

        it('без НДС: отличаются сумма договора, сумма без налога, строка «с налогом» и contract_months', () => {
            const without = budget(example(4), CONTRACT_LTYPE.SERVICE);
            const withMonths = budget(example(4), CONTRACT_LTYPE.SERVICE, 12);

            expect(diffKeys(withMonths, without)).toEqual(
                [
                    'contract_months',
                    'contract_months_string',
                    'contract_total_sum',
                    'contract_total_sum_string',
                    'contract_total_sum_without_tax',
                    'total_full_string',
                ].sort(),
            );
        });

        it('с НДС и скидкой: к ним добавляются налог и скидка от общей суммы', () => {
            const discounted = {
                ...service4,
                price: {
                    ...service4.price,
                    discount: { precent: 0.8 },
                },
            } as unknown as ProductRowDto;
            const without = budget(
                discounted,
                CONTRACT_LTYPE.SERVICE,
                null,
                true,
            );
            const withMonths = budget(
                discounted,
                CONTRACT_LTYPE.SERVICE,
                12,
                true,
            );

            expect(diffKeys(withMonths, without)).toEqual(
                [
                    'contract_months',
                    'contract_months_string',
                    'contract_total_sum',
                    'contract_total_sum_string',
                    'contract_total_sum_without_tax',
                    'contract_total_sum_without_tax_string',
                    'tax_note',
                    'tax_sum',
                    'tax_sum_string',
                    'total_discount_sum',
                    'total_discount_sum_string',
                    'total_full_string',
                ].sort(),
            );
        });

        it('количество, строки количества, помесячные и предоплатные поля совпадают', () => {
            const without = budget(example(4), CONTRACT_LTYPE.SERVICE);
            const withMonths = budget(example(4), CONTRACT_LTYPE.SERVICE, 12);
            const printedBySpecification = [
                'total_product_name',
                'total_month_sum',
                'total_month_sum_string',
                'total_measure',
                'total_month_quantity',
                'total_month_quantity_string',
                'total_product_quantity',
                'total_product_quantity_string',
                'total_prepayment_quantity',
                'total_prepayment_quantity_string',
                'total_prepayment_sum',
                'total_prepayment_sum_string',
                'total_discount_sum_month',
                'total_discount_sum_month_string',
            ] as const;

            for (const key of printedBySpecification) {
                expect({ key, value: withMonths[key] }).toEqual({
                    key,
                    value: without[key],
                });
            }
        });
    });
});

describe('DocumentTotalRowService.getContractData: НДС по поставщику', () => {
    it('поставщик на НДС, договор услуг: «в т.ч. НДС 5%» и суммы налога', () => {
        const data = service.getContractData(
            service4,
            ClientTypeEnum.ORG,
            true,
            { contractType: CONTRACT_LTYPE.SERVICE },
        );

        expect(data.with_tax).toBe(true);
        expect(data.tax_rate).toBe('5%');
        // 32748 × 5 / 105
        expect(data.tax_sum).toBe('1559.43');
        expect(data.tax_clause).toBe(
            'Оплата услуг производится с учетом НДС 5% на основании подпункта 1 пункта 8 статьи 164 НК РФ.',
        );
        expect(data.tax_note).toBe(
            `в т.ч. НДС 5% — 1559.43 (${formatRuble(1559.43)})`,
        );
        // 8187 × 5 / 105
        expect(data.tax_sum_month).toBe('389.86');
        expect(data.tax_note_month).toBe(
            `в т.ч. НДС 5% — 389.86 (${formatRuble(389.86)})`,
        );
    });

    it('поставщик без НДС, договор услуг: «без НДС» со ссылкой на ст. 145', () => {
        const data = service.getContractData(
            service4,
            ClientTypeEnum.ORG,
            false,
            { contractType: CONTRACT_LTYPE.SERVICE },
        );

        expect(data.with_tax).toBe(false);
        expect(data.tax_clause).toBe(
            'Оплата услуг производится без учета НДС в соответствии с абз. 3 п. 1 ст. 145 НК РФ.',
        );
        expect(data.tax_note).toBe('без налога на добавленную стоимость');
        expect(data.tax_note_month).toBe('без налога на добавленную стоимость');
        expect(data.tax_sum).toBe('');
        expect(data.tax_sum_month).toBe('');
        expect(data.tax_sum_month_string).toBe('');
        expect(data.total_full_string).toBe(
            `32748.00 руб. (${formatRuble(32748)})`,
        );
    });

    it('лицензия: НДС нет и с поставщиком на НДС (признак приходит через getWithTax как false)', () => {
        // getWithTax(provider.withTax = true, LIC) → false: лицензия НДС не включает
        const data = service.getContractData(lic6, ClientTypeEnum.ORG, false, {
            contractType: CONTRACT_LTYPE.LIC,
        });

        expect(data.with_tax).toBe(false);
        expect(data.tax_sum).toBe('');
        expect(data.tax_clause).toBe('Оплата производится без учета НДС.');
        expect(data.tax_note).toBe('без налога на добавленную стоимость');
    });

    it('бюджетник на НДС: налог берётся с общей суммы за срок договора', () => {
        const data = budget(example(1), CONTRACT_LTYPE.SERVICE, 12, true);

        expect(data.contract_total_sum).toBe('677839.92');
        expect(data.tax_sum).toBe(taxIncludedIn(677839.92).toFixed(2));
        expect(data.tax_note).toContain(data.tax_sum);
        // налог в месяце — от помесячной суммы
        expect(data.tax_sum_month).toBe(taxIncludedIn(56486.66).toFixed(2));
    });
});
