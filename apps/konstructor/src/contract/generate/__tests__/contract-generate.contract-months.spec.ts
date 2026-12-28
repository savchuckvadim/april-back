import { Logger } from '@nestjs/common';
import { ClientTypeEnum } from '@app/konstructor/document-generate/type/client.type';
import { CONTRACT_LTYPE } from '@app/konstructor/document-generate/type/contract.type';
import { DocumentProductRowService } from '@app/konstructor/document-generate/product-rows/product-row.service';
import { DocumentTotalRowService } from '@app/konstructor/document-generate/product-rows/total-row.service';
import { ContractGenerateDto } from '../dto/contract-generate.dto';
import { ContractGenerateService } from '../services/contract-generate.service';

// шаблонизатор и zip подменены: проверяем данные, которые уходят в шаблон
jest.mock('pizzip', () => ({
    __esModule: true,
    default: jest
        .fn()
        .mockImplementation(() => ({ file: jest.fn().mockReturnValue([]) })),
}));
jest.mock('docxtemplater', () => ({
    __esModule: true,
    default: jest.fn().mockImplementation(() => ({
        render: jest.fn(),
        toBuffer: jest.fn().mockReturnValue(Buffer.from('docx')),
    })),
}));

/** Строка таблицы: цена за месяц и количество месяцев, как у договора услуг. */
const row = (name: string, current: number, quantity: number) => ({
    name,
    price: {
        default: current,
        current,
        quantity,
        sum: Number((current * quantity).toFixed(2)),
        month: current,
        measure: { name: 'мес.' },
        discount: { precent: 1 },
    },
    product: {
        name,
        contractCoefficient: 1,
        quantityForKp: '',
        contract: { contract: null },
    },
    supply: { name: 'Интернет 1 ОД', forkp: '' },
});

/**
 * Состав примера «Гл. Бухгалтер + Правовой консалтинг + СТАР-16»: сумма за
 * месяц 56486.66 одной единицы, в строках количество 4 (его договор
 * бюджетника игнорирует).
 */
const rows = (quantity: number) => [
    row('Гарант Главный бухгалтер', 30000, quantity),
    row('Правовой консалтинг', 20000, quantity),
    row('СТАР-16', 6486.66, quantity),
];
const totalRow = (quantity: number) =>
    row('Гл. Бухгалтер + Правовой консалтинг + СТАР-16', 56486.66, quantity);

const dto = (
    over: Partial<ContractGenerateDto> = {},
    quantity = 4,
): ContractGenerateDto =>
    ({
        domain: 'gsr.bitrix24.ru',
        dealId: '77',
        userId: 5,
        providerId: 12,
        contractType: CONTRACT_LTYPE.SERVICE,
        clientType: ClientTypeEnum.ORG_STATE,
        contractNumber: '16',
        contract: {
            contract: { name: 'Договор услуг', productName: 'Услуги' },
            prepayment: 1,
        },
        total: totalRow(quantity),
        rows: rows(quantity),
        complect: [],
        regions: {},
        contractSpecificationState: { items: [] },
        bxrq: { fields: [] },
        supply: { type: 'internet' },
        ...over,
    }) as unknown as ContractGenerateDto;

const build = (withTax = false) =>
    new ContractGenerateService(
        {
            readFile: jest.fn().mockResolvedValue(Buffer.from('t')),
            saveFile: jest.fn().mockResolvedValue('saved.docx'),
            countFilesInDirectory: jest.fn().mockResolvedValue(0),
        } as never,
        { createPublicLink: jest.fn().mockResolvedValue('/f') } as never,
        { get: jest.fn().mockReturnValue('https://api.example') } as never,
        {
            findById: jest.fn().mockResolvedValue({ id: 12, withTax }),
        } as never,
        { getInfoblocks: jest.fn().mockReturnValue({}) } as never,
        new DocumentProductRowService(),
        {
            enrichRows: jest.fn((r: unknown[]) => Promise.resolve(r)),
            enrichRow: jest.fn((r: unknown) => Promise.resolve(r)),
        } as never,
        { getContractHeaderText: jest.fn().mockReturnValue('') } as never,
        {
            getRqs: jest.fn().mockReturnValue({ we_rq: [], client_rq: [] }),
        } as never,
        { getSpecification: jest.fn().mockReturnValue({}) } as never,
        {
            resolve: jest
                .fn()
                .mockResolvedValue({ path: 'p', templateId: '1' }),
        } as never,
        new DocumentTotalRowService(),
    );

describe('ContractGenerateService: общая сумма договора бюджетника', () => {
    let warn: jest.SpyInstance;

    beforeEach(() => {
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => warn.mockRestore());

    it('п. 4.5: сумма за месяц × contractMonths, а не цена × количество', async () => {
        const { data } = await build().generateContract(
            dto({ contractMonths: 12 }),
        );

        expect(data.contract_total_sum).toBe('677839.92');
        expect(data.contract_total_sum_string).toBe(
            '(Шестьсот семьдесят семь тысяч восемьсот тридцать девять рублей 92 копейки)',
        );
        // срок для п. 4.5 — новые метки
        expect(data.contract_months).toBe(12);
        expect(data.contract_months_string).toBe('двенадцать месяцев');
        // количество по товару от contractMonths не зависит
        expect(data.total_quantity_string).toBe('4 месяца');
        expect(warn).not.toHaveBeenCalled();
    });

    it('все данные документа, кроме суммы договора и меток срока, не зависят от contractMonths', async () => {
        const without = (await build().generateContract(dto())).data;
        const withMonths = (
            await build().generateContract(dto({ contractMonths: 12 }))
        ).data;
        const asRecord = (data: object) => data as Record<string, unknown>;
        const changedKeys = (after: object, before: object): string[] =>
            Object.keys(after)
                .filter(
                    key =>
                        JSON.stringify(asRecord(after)[key]) !==
                        JSON.stringify(asRecord(before)[key]),
                )
                .sort();
        const sumKeys = [
            'contract_months',
            'contract_months_string',
            'contract_total_sum',
            'contract_total_sum_string',
            'contract_total_sum_without_tax',
            'total_full_string',
        ];

        // единственная спецификация несёт те же итоги, что корень данных
        expect(changedKeys(withMonths, without)).toEqual(
            [...sumKeys, 'specifications'].sort(),
        );
        expect(
            changedKeys(
                withMonths.specifications[0],
                without.specifications[0],
            ),
        ).toEqual([...sumKeys].sort());
    });

    it('спецификация №2 собирается так же, как без contractMonths', async () => {
        const without = (await build().generateContract(dto())).data;
        const withMonths = (
            await build().generateContract(dto({ contractMonths: 12 }))
        ).data;

        // «Итого сумма за 1 месяц: 56486.66 (…)»
        expect(withMonths.total_month_sum).toBe('56486.66');
        expect(withMonths.total_month_sum_string).toBe(
            '(Пятьдесят шесть тысяч четыреста восемьдесят шесть рублей 66 копеек)',
        );
        // таблица товаров, строка «Итого», предоплата бюджетника: один месяц
        expect(withMonths.products).toEqual(without.products);
        expect(withMonths.total_month_sum).toBe(without.total_month_sum);
        expect(withMonths.total_month_sum_string).toBe(
            without.total_month_sum_string,
        );
        expect(withMonths.total_prepayment_sum).toBe(
            without.total_prepayment_sum,
        );
        expect(withMonths.total_prepayment_quantity_string).toBe('1 месяц');
        // итоговая строка «Итого: 56486.66 | 1 | мес. | 56486.66»
        expect(withMonths.total_quantity).toBe('1');
        expect(withMonths.total_quantity).toBe(without.total_quantity);
        expect(withMonths.total_quantity_string).toBe(
            without.total_quantity_string,
        );
        expect(withMonths.productSum).toBe(without.productSum);
        expect(withMonths.productPrice).toBe(without.productPrice);
        expect(withMonths.productQuantity).toBe(without.productQuantity);
        expect(withMonths.total_measure).toBe(without.total_measure);
        // общая и помесячная сумма — разные значения
        expect(withMonths.contract_total_sum).not.toBe(
            withMonths.total_month_sum,
        );
    });

    it('нет contractMonths: прежняя сумма (цена × количество) и запись в лог', async () => {
        const { data } = await build().generateContract(dto());

        expect(data.contract_total_sum).toBe('225946.64');
        expect(warn).toHaveBeenCalledTimes(1);
        const [message] = warn.mock.calls[0] as [string];
        expect(message).toContain('contractMonths');
    });

    it('лицензия бюджетника: contractMonths не читается и в лог ничего не пишется', async () => {
        const lic = dto({
            contractType: CONTRACT_LTYPE.LIC,
            contractMonths: 3,
        });
        const { data } = await build().generateContract(lic);

        expect(data.contract_total_sum).toBe('225946.64');
        expect(warn).not.toHaveBeenCalled();
    });

    it('коммерческий клиент: contractMonths не меняет документ, лог пустой', async () => {
        const commercial = (months?: number) =>
            dto({ clientType: ClientTypeEnum.ORG, contractMonths: months });
        const without = (await build().generateContract(commercial())).data;
        const withMonths = (await build().generateContract(commercial(12)))
            .data;

        expect(withMonths).toEqual(without);
        // аванс — по количеству товара, сумма в месяц — за единицу
        expect(withMonths.total_prepayment_sum).toBe('225946.64');
        expect(withMonths.total_prepayment_quantity_string).toBe('4 месяца');
        expect(withMonths.total_month_sum).toBe('56486.66');
        expect(warn).not.toHaveBeenCalled();
    });
});

describe('ContractGenerateService: НДС в данных договора', () => {
    it('поставщик на НДС, услуги: метки «в т.ч. НДС 5%», налог в строках товара', async () => {
        const { data } = await build(true).generateContract(
            dto({ clientType: ClientTypeEnum.ORG }),
        );

        expect(data.with_tax).toBe(true);
        expect(data.tax_rate).toBe('5%');
        expect(data.tax_clause).toContain('с учетом НДС 5%');
        expect(data.tax_note).toMatch(/^в т\.ч\. НДС 5% — /);
        expect(data.tax_sum).not.toBe('');
        expect(data.products[0].taxSum).not.toBe('');
    });

    it('поставщик без НДС: «без НДС», налога нет и в строках товара', async () => {
        const { data } = await build(false).generateContract(
            dto({ clientType: ClientTypeEnum.ORG }),
        );

        expect(data.with_tax).toBe(false);
        expect(data.tax_clause).toBe(
            'Оплата услуг производится без учета НДС в соответствии с абз. 3 п. 1 ст. 145 НК РФ.',
        );
        expect(data.tax_note).toBe('без налога на добавленную стоимость');
        expect(data.tax_sum).toBe('');
        expect(data.products[0].taxSum).toBe('');
        expect(data.products[0].taxSumString).toBe('');
    });

    it('лицензия у поставщика на НДС: НДС нет в договоре, в сумме и в строках', async () => {
        const { data } = await build(true).generateContract(
            dto({
                clientType: ClientTypeEnum.ORG,
                contractType: CONTRACT_LTYPE.LIC,
            }),
        );

        expect(data.with_tax).toBe(false);
        expect(data.tax_clause).toBe('Оплата производится без учета НДС.');
        expect(data.tax_note).toBe('без налога на добавленную стоимость');
        expect(data.tax_sum).toBe('');
        expect(data.total_full_string).not.toContain('НДС');
        expect(data.products[0].taxSum).toBe('');
    });

    it('бюджетник у поставщика на НДС: налог от общей суммы за срок договора', async () => {
        const { data } = await build(true).generateContract(
            dto({ contractMonths: 12 }),
        );

        expect(data.contract_total_sum).toBe('677839.92');
        expect(data.with_tax).toBe(true);
        // 677839.92 × 5 / 105
        expect(data.tax_sum).toBe('32278.09');
        expect(data.contract_total_sum_without_tax).toBe('645561.83');
        expect(data.total_full_string).toContain('677839.92');
        expect(data.total_full_string).toContain('НДС 5%');
    });
});
