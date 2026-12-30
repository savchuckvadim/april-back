import { BadRequestException } from '@nestjs/common';
import { formatMoney } from '../../../document-generate/lib/rubles.util';
import { ClientTypeEnum } from '../../../document-generate/type/client.type';
import { ContractGenerateDto } from '../dto/contract-generate.dto';
import { parseSpecificationLines } from '../lib/specification-lines.util';
import { ContractGenerateService } from '../services/contract-generate.service';
import type {
    ContractGenerateResult,
    ContractGenerateTemplateProps,
} from '../type/contract-generate.type';
import {
    contractRequest,
    FIXTURE_DOMAIN,
    garantSet,
    JURIST,
    LEGAL_TECH,
    OFFICE,
    proximaSupply,
    variantOf,
} from './fixtures/contract-request.fixture';
import { createContractService } from './fixtures/contract-service.fixture';
import {
    docxOf,
    paragraph,
    plainTextOf,
} from './fixtures/docx-template.fixture';

/**
 * Договор по шаблонам с циклами: настоящая сборка данных (сервисы расчёта
 * боевые) и настоящий docxtemplater на DOCX в памяти. Подменены только
 * хранилище, поставщик, ссылки и выбор шаблона.
 */

/** Шаблон прежнего вида: плоские поля, один цикл строк товара. */
const FLAT_TEMPLATE = docxOf([
    paragraph('Договор {contract_number}'),
    paragraph('Наименование: {complect_name}'),
    paragraph('Блоки: {infoblocks}'),
    paragraph('Итого: {contract_total_sum}'),
    paragraph('{#products}'),
    paragraph('Строка {productNumber}: {productName}'),
    paragraph('{/products}'),
]);

/** Шаблон с блоком на каждый Гарант, без цикла спецификаций. */
const GARANTS_TEMPLATE = docxOf([
    paragraph('{#gar', 'ants}'),
    paragraph('Гарант {garant_number}: {complect_name}'),
    paragraph('Legal Tech: {legal_techs}'),
    paragraph('Размещение: {supply_contract}'),
    paragraph('{/garants}'),
    paragraph('Итого: {contract_total_sum}'),
]);

/** Шаблон с циклом спецификаций, в нём блоки Гарантов и строки товара. */
const SPECIFICATIONS_TEMPLATE = docxOf([
    paragraph('{#specifications}'),
    paragraph('Спецификация № {specification_number} {specification_title}'),
    paragraph('{#garants}'),
    paragraph('Гарант {garant_number}: {complect_name}'),
    paragraph('{/garants}'),
    paragraph('{#products}'),
    paragraph('Товар {specification_number}.{productNumber}: {productName}'),
    paragraph('{/products}'),
    paragraph('Сумма спецификации: {contract_total_sum}'),
    paragraph('{/specifications}'),
    paragraph('Всего по договору: {contract_total_sum}'),
]);

interface Rendered {
    result: ContractGenerateResult;
    text: string;
    readFile: jest.Mock;
    saveFile: jest.Mock;
}

const generate = async (
    template: Buffer,
    dto: ContractGenerateDto,
): Promise<Rendered> => {
    const readFile = jest.fn().mockResolvedValue(template);
    let saved = Buffer.alloc(0);
    const saveFile = jest.fn((buffer: Buffer) => {
        saved = buffer;
        return Promise.resolve('/tmp/contract.docx');
    });
    const service: ContractGenerateService = createContractService({
        storage: { readFile, saveFile },
    });
    const { result } = await service.generateContractFile(dto);
    return { result, text: plainTextOf(saved), readFile, saveFile };
};

/** Плоские поля корня: без циклов Гарантов и спецификаций. */
const withoutLoops = (
    data: ContractGenerateTemplateProps,
): Partial<ContractGenerateTemplateProps> => {
    const copy: Partial<ContractGenerateTemplateProps> = { ...data };
    delete copy.garants;
    delete copy.garants_count;
    delete copy.is_multi_garant;
    delete copy.specifications;
    return copy;
};

const sumOf = (...sums: number[]): string =>
    formatMoney(sums.reduce((acc, value) => acc + value, 0));

const single = garantSet([OFFICE, JURIST]);
const three = garantSet([OFFICE, JURIST, LEGAL_TECH]);

describe('договор без вариантов и без разделов: данные прежние', () => {
    it('одна спецификация, её поля лежат в корне под прежними именами', async () => {
        const { result } = await generate(
            FLAT_TEMPLATE,
            contractRequest(single),
        );
        const { data } = result;
        const flat = parseSpecificationLines(FIXTURE_DOMAIN, single.items);

        expect(data.specifications).toHaveLength(1);
        expect(data.specifications_count).toBe(1);
        expect(data.is_multi_specification).toBe(false);

        const [specification] = data.specifications;
        expect(specification.specification_number).toBe(1);
        expect(specification.specification_title).toBe('');
        for (const key of [
            'complect_name',
            'infoblocks',
            'legal_techs',
            'specification_services',
            'specification_pk',
            'supply_contract',
            'supply_comment_1',
            'logins_quantity',
        ] as const) {
            expect(data[key]).toBe(flat[key]);
            expect(specification[key]).toBe(flat[key]);
        }
        expect(data.contract_total_sum).toBe(sumOf(single.total.price.sum));
        expect(specification.contract_total_sum).toBe(data.contract_total_sum);
    });

    it('строки товара прежние, у каждой добавлен номер спецификации', async () => {
        const { result } = await generate(
            FLAT_TEMPLATE,
            contractRequest(single),
        );

        expect(result.data.products).toHaveLength(2);
        expect(
            result.data.products.map(row => [
                row.productNumber,
                row.productName,
                row.specification_number,
            ]),
        ).toEqual([
            [1, OFFICE.title, 1],
            [2, JURIST.title, 1],
        ]);
        expect(result.data.specifications[0].products).toEqual(
            result.data.products,
        );
    });

    it('один Гарант собран из плоских данных: шаблон с циклом garants печатается на старом запросе', async () => {
        const { result, text } = await generate(
            GARANTS_TEMPLATE,
            contractRequest(single),
        );
        const flat = parseSpecificationLines(FIXTURE_DOMAIN, single.items);

        expect(result.data.garants).toHaveLength(1);
        expect(result.data.garants_count).toBe(1);
        expect(result.data.is_multi_garant).toBe(false);
        expect(result.data.garants[0]).toMatchObject({
            garant_number: 1,
            specification_number: 1,
            complect_name: flat.complect_name,
            supply_contract: flat.supply_contract,
        });
        expect(result.data.specifications[0].garants).toEqual(
            result.data.garants,
        );
        // плоское название с обёрткой: у Гаранта из плоских данных оно прежнее
        expect(text).toMatch(/Гарант 1:\s+ГАРАНТ-Профессионал\. Офис/);
        expect(text).toContain(JURIST.title);
        expect(text).toContain('Интернет-версия 3 ОД');
    });

    it('шаблон прежнего вида печатается как раньше: поля и цикл строк товара', async () => {
        const { text, result } = await generate(
            FLAT_TEMPLATE,
            contractRequest(single),
        );

        expect(text).toContain('Договор 17/26');
        expect(text).toContain(`Итого: ${result.data.contract_total_sum}`);
        expect(text).toContain(`Строка 1: ${OFFICE.title}`);
        expect(text).toContain(`Строка 2: ${JURIST.title}`);
        expect(text).not.toContain('undefined');
    });

    it('пустые complects и variants равнозначны их отсутствию', async () => {
        const plain = await generate(FLAT_TEMPLATE, contractRequest(single));
        const empty = await generate(
            FLAT_TEMPLATE,
            contractRequest(single, { complects: [], variants: [] }),
        );

        expect(empty.result.data).toEqual(plain.result.data);
    });

    it('один вариант в variants печатается как запрос без вариантов', async () => {
        const plain = await generate(FLAT_TEMPLATE, contractRequest(single));
        const withOne = await generate(
            FLAT_TEMPLATE,
            contractRequest(single, {
                variants: [variantOf('Единственный', [OFFICE])],
            }),
        );

        expect(withOne.result.data).toEqual(plain.result.data);
        expect(withOne.result.data.specifications[0].specification_title).toBe(
            '',
        );
    });
});

describe('договор с разделами по Гарантам (complects)', () => {
    it('на каждый Гарант свой блок: название, Legal Tech и вид размещения из его раздела и строки', async () => {
        const { result, text } = await generate(
            GARANTS_TEMPLATE,
            contractRequest(three, { sections: true }),
        );

        expect(result.data.specifications).toHaveLength(1);
        expect(result.data.specifications[0].garants_count).toBe(3);
        expect(result.data.specifications[0].is_multi_garant).toBe(true);
        expect(result.data.is_multi_garant).toBe(true);
        expect(result.data.garants.map(garant => garant.garant_number)).toEqual(
            [1, 2, 3],
        );
        expect(text.indexOf(`Гарант 1: ${OFFICE.title}`)).toBeGreaterThan(-1);
        expect(text.indexOf(`Гарант 2: ${JURIST.title}`)).toBeGreaterThan(
            text.indexOf(`Гарант 1: ${OFFICE.title}`),
        );
        expect(text.indexOf(`Гарант 3: ${LEGAL_TECH.title}`)).toBeGreaterThan(
            text.indexOf(`Гарант 2: ${JURIST.title}`),
        );
        // Legal Tech есть у третьего Гаранта и печатается один раз
        expect(text.match(/Сутяжник/g)).toHaveLength(1);
        expect(text).toContain('Интернет-версия 5 ОД');
        expect(text).toContain('Интернет-версия 3 ОД');
    });

    it('плоские поля договора при разделах не меняются', async () => {
        const plain = await generate(FLAT_TEMPLATE, contractRequest(three));
        const sections = await generate(
            FLAT_TEMPLATE,
            contractRequest(three, { sections: true }),
        );
        expect(withoutLoops(sections.result.data)).toEqual(
            withoutLoops(plain.result.data),
        );
    });

    it('rowIndex за пределами rows — 400, документ не сохраняется', async () => {
        const dto = contractRequest(three, { sections: true });
        dto.complects = [{ ...three.sections[0], rowIndex: 9 }];
        const readFile = jest.fn().mockResolvedValue(GARANTS_TEMPLATE);
        const saveFile = jest.fn();
        const service = createContractService({
            storage: { readFile, saveFile },
        });

        await expect(service.generateContractFile(dto)).rejects.toThrow(
            BadRequestException,
        );
        expect(saveFile).not.toHaveBeenCalled();
    });
});

describe('все варианты одним договором (variants)', () => {
    const variants = () => [
        variantOf('Офис и Юрист', [OFFICE, JURIST]),
        variantOf('Legal Tech', [LEGAL_TECH]),
        variantOf('Офис', [OFFICE]),
    ];
    const request = () => contractRequest(single, { variants: variants() });

    it('по спецификации на вариант: номера, названия, свои Гаранты и итоги', async () => {
        const { result } = await generate(SPECIFICATIONS_TEMPLATE, request());
        const { data } = result;
        const [first, second, third] = variants();

        expect(data.specifications_count).toBe(3);
        expect(data.is_multi_specification).toBe(true);
        expect(
            data.specifications.map(item => [
                item.specification_number,
                item.specification_title,
                item.garants_count,
                item.is_multi_garant,
            ]),
        ).toEqual([
            [1, 'Офис и Юрист', 2, true],
            [2, 'Legal Tech', 1, false],
            [3, 'Офис', 1, false],
        ]);
        expect(
            data.specifications.map(item => item.contract_total_sum),
        ).toEqual([
            sumOf(first.total.price.sum),
            sumOf(second.total.price.sum),
            sumOf(third.total.price.sum),
        ]);
        expect(data.specifications[1].garants[0].complect_name).toContain(
            LEGAL_TECH.title,
        );
        expect(data.specifications[1].legal_techs).toContain('Сутяжник');
        expect(data.specifications[0].legal_techs).toBe('');
    });

    it('общие итоги корня — по сумме вариантов', async () => {
        const { result } = await generate(SPECIFICATIONS_TEMPLATE, request());
        const [first, second, third] = variants();
        const total = sumOf(
            first.total.price.sum,
            second.total.price.sum,
            third.total.price.sum,
        );

        expect(result.data.contract_total_sum).toBe(total);
        expect(result.data.total_prepayment_sum).toBe(total);
        expect(result.data.contract_total_sum_string).toContain('рубл');
        // срок один у всех вариантов и остаётся сроком договора
        expect(result.data.total_quantity_string).toBe('12 месяцев');
    });

    it('строки корня — всех вариантов подряд, у каждой номер спецификации', async () => {
        const { result } = await generate(SPECIFICATIONS_TEMPLATE, request());

        expect(
            result.data.products.map(row => [
                row.specification_number,
                row.productNumber,
                row.productName,
            ]),
        ).toEqual([
            [1, 1, OFFICE.title],
            [1, 2, JURIST.title],
            [2, 1, LEGAL_TECH.title],
            [3, 1, OFFICE.title],
        ]);
    });

    it('блоки Гарантов корня — всех спецификаций подряд, номер Гаранта внутри спецификации', async () => {
        const { result } = await generate(SPECIFICATIONS_TEMPLATE, request());

        expect(
            result.data.garants.map(garant => [
                garant.specification_number,
                garant.garant_number,
            ]),
        ).toEqual([
            [1, 1],
            [1, 2],
            [2, 1],
            [3, 1],
        ]);
    });

    it('шаблон с циклом спецификаций печатает каждую спецификацию и общую сумму', async () => {
        const { result, text } = await generate(
            SPECIFICATIONS_TEMPLATE,
            request(),
        );

        for (const heading of [
            'Спецификация № 1 Офис и Юрист',
            'Спецификация № 2 Legal Tech',
            'Спецификация № 3 Офис',
            `Гарант 2: ${JURIST.title}`,
            `Товар 2.1: ${LEGAL_TECH.title}`,
            `Товар 3.1: ${OFFICE.title}`,
            `Всего по договору: ${result.data.contract_total_sum}`,
        ]) {
            expect(text).toContain(heading);
        }
        expect(text).not.toContain('undefined');
    });

    it('вариант без своей спецификации берёт поля из своего наполнения', async () => {
        const bare = variantOf('Юрист', [JURIST]);
        delete bare.contractSpecificationState;
        const { result } = await generate(
            SPECIFICATIONS_TEMPLATE,
            contractRequest(single, {
                variants: [variantOf('Офис', [OFFICE]), bare],
            }),
        );
        const [, second] = result.data.specifications;

        expect(second.complect_name).toContain(JURIST.title);
        expect(second.infoblocks).toContain('Судебная практика');
        expect(second.specification_pk).toBe(
            'Правовая поддержка: Горячая линия',
        );
        expect(second.supply_contract).toContain('Интернет-версия 5 ОД');
    });

    it('регионы варианта печатаются в его списках инфоблоков, без них берутся регионы запроса', async () => {
        const region = (infoblock: string) => ({ infoblock });
        const own = variantOf('Офис', [OFFICE]);
        own.regions = {
            inComplect: [region('Регион варианта')],
            favorite: [],
            noWidth: [],
        } as never;
        const { result } = await generate(
            SPECIFICATIONS_TEMPLATE,
            contractRequest(single, {
                regions: {
                    inComplect: [region('Регион запроса')],
                    favorite: [],
                    noWidth: [],
                } as never,
                variants: [own, variantOf('Юрист', [JURIST])],
            }),
        );
        const [first, second] = result.data.specifications;
        const blocks = (item: typeof first): string[] => [
            ...item.infoblocksLeft,
            ...item.infoblocksRight,
        ];

        expect(blocks(first)).toContain('Регион варианта');
        expect(blocks(first)).not.toContain('Регион запроса');
        expect(blocks(second)).toContain('Регион запроса');
    });

    it('разный срок вариантов — 400 по-русски до чтения шаблона', async () => {
        const dto = contractRequest(single, {
            variants: [
                variantOf('Офис', [OFFICE]),
                variantOf('Юрист на полгода', [JURIST], { months: 6 }),
            ],
        });
        const readFile = jest.fn();
        const service = createContractService({
            storage: { readFile, saveFile: jest.fn() },
        });

        await expect(service.generateContractFile(dto)).rejects.toThrow(
            /срок у них разный \(12 и 6 мес\.\)/,
        );
        expect(readFile).not.toHaveBeenCalled();
    });

    it('бюджетник с датами договора: количество у вариантов своё, срок и суммы по датам', async () => {
        const dto = contractRequest(single, {
            clientType: ClientTypeEnum.ORG_STATE,
            contractMonths: 12,
            variants: [
                variantOf('Офис', [OFFICE], { months: 1 }),
                variantOf('Юрист', [JURIST], { months: 3 }),
            ],
        });
        const { data } = (await generate(SPECIFICATIONS_TEMPLATE, dto)).result;

        expect(
            data.specifications.map(item => item.contract_total_sum),
        ).toEqual([
            sumOf(OFFICE.monthPrice * 12),
            sumOf(JURIST.monthPrice * 12),
        ]);
        expect(data.contract_total_sum).toBe(
            sumOf(OFFICE.monthPrice * 12, JURIST.monthPrice * 12),
        );
        expect(data.contract_months).toBe(12);
    });

    it('разный вид поставки вариантов — 400 по-русски', async () => {
        const dto = contractRequest(single, {
            variants: [
                variantOf('Офис', [OFFICE]),
                variantOf('Офис на флэшке', [OFFICE], {
                    supply: proximaSupply(),
                }),
            ],
        });
        const service = createContractService({
            storage: { readFile: jest.fn(), saveFile: jest.fn() },
        });

        await expect(service.generateContractFile(dto)).rejects.toThrow(
            /вид поставки у них разный \(интернет и проксима\)/,
        );
    });

    it('шаблон без цикла спецификаций при нескольких вариантах — 400, файл не сохраняется', async () => {
        for (const template of [FLAT_TEMPLATE, GARANTS_TEMPLATE]) {
            const { readFile, saveFile } = {
                readFile: jest.fn().mockResolvedValue(template),
                saveFile: jest.fn(),
            };
            const service = createContractService({
                storage: { readFile, saveFile },
            });

            await expect(
                service.generateContractFile(request()),
            ).rejects.toThrow(
                /шаблон договора не поддерживает несколько спецификаций/,
            );
            expect(saveFile).not.toHaveBeenCalled();
        }
    });

    it('тот же старый шаблон на одном варианте не отклоняется', async () => {
        const { text } = await generate(
            FLAT_TEMPLATE,
            contractRequest(single, {
                variants: [variantOf('Единственный', [OFFICE])],
            }),
        );

        expect(text).toContain('Договор 17/26');
    });
});
