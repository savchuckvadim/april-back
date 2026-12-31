import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import type { ProviderService } from '@lib/portal-lib/konstructor/provider';
import {
    garantSet,
    generalSetsOf,
    JURIST,
    LEGAL_TECH,
    OFFICE,
    variantOf,
} from '@app/konstructor/contract/generate/__tests__/fixtures/contract-request.fixture';
import type { DocumentVariantDto } from '@app/konstructor/document-generate/dto/document-variant/document-variant.dto';
import { ContractSpecificationCodeEnum } from '@app/konstructor/document-generate/dto/specification/specification.dto';
import type { ErPacketCatalogService } from '@app/konstructor/document-generate/infoblocks/er-packet-catalog.service';
import { ClientTypeEnum } from '@app/konstructor/document-generate/type/client.type';
import { CONTRACT_LTYPE } from '@app/konstructor/document-generate/type/contract.type';
import { ComplectModeEnum } from '@app/konstructor/modules/inner-deal/type/complect-composition.type';
import { InitSupplyDto } from '../dto/init-supply.dto';
import type { SupplyTimelineEntry } from '../lib/supply-timeline-entry';
import type { InitSupplyBxrqService } from '../services/bxrq/init-supply-bxrq.service';
import { ArmCommentService } from '../services/rpa-timeline-comment/arm-comment.service';
import { ComplectCommentService } from '../services/rpa-timeline-comment/complect-comment.service';
import { ContractCommentService } from '../services/rpa-timeline-comment/contract-comment.service';
import { GoodsCommentService } from '../services/rpa-timeline-comment/goods-comment.service';
import { InfoblockConsaltingService } from '../services/rpa-timeline-comment/infoblock/infoblock-consalting.service';
import { InfoblockGeneralService } from '../services/rpa-timeline-comment/infoblock/infoblock-general.service';
import { InfoblockLtService } from '../services/rpa-timeline-comment/infoblock/infoblock-lt.service';
import { InfoblockOtherService } from '../services/rpa-timeline-comment/infoblock/infoblock-other.service';
import { InfoblocksCommentService } from '../services/rpa-timeline-comment/infoblocks-comment.service';
import { InitSupplyTimelineCommentService } from '../services/rpa-timeline-comment/init-supply-timeline-comment.service';
import { ProviderCommentService } from '../services/rpa-timeline-comment/provider-comment.service';
import { RqCommentService } from '../services/rpa-timeline-comment/rq-comment.service';
import { TotalSumCommentService } from '../services/rpa-timeline-comment/total-comment.service';
import { prevFrontRequest } from './fixtures/prev-front-request.fixture';

const NAME_CODE: string = ContractSpecificationCodeEnum.COMPLECT_NAME;

const makeService = () =>
    new InitSupplyTimelineCommentService(
        new ArmCommentService(),
        new ProviderCommentService({
            findById: () => Promise.resolve({ shortname: 'ООО «ГСР»' }),
        } as unknown as ProviderService),
        new RqCommentService({
            getBxrqValues: () => ({
                fullName: 'ООО «Ромашка»',
                inn: '2636800000',
                address: 'Ставрополь',
            }),
        } as unknown as InitSupplyBxrqService),
        new InfoblockConsaltingService(),
        new ComplectCommentService(),
        new GoodsCommentService(),
        new InfoblocksCommentService(
            new InfoblockGeneralService(),
            new InfoblockOtherService(),
            new InfoblockLtService(),
        ),
        new ContractCommentService(),
        new TotalSumCommentService(),
        {
            getPackets: () => Promise.resolve([]),
        } as unknown as ErPacketCatalogService,
    );

/** Заявка: сверху данные открытой сборки, в `variants` участники. */
const requestOf = (over: Partial<InitSupplyDto> = {}): InitSupplyDto => {
    const open = garantSet([OFFICE]);
    return {
        domain: 'gsr.bitrix24.ru',
        dealId: 226943,
        clientArmId: '',
        complectArmIds: ['101'],
        providerId: 1,
        clientType: { code: ClientTypeEnum.ORG },
        region: { title: 'Ставропольский край', name: 'stavropol' },
        contractType: 'service',
        contract: { prepayment: 1 },
        supply: { name: 'Интернет 3 ОД', type: 'internet' },
        total: [open.total],
        contractSpecificationState: { items: open.items },
        ...over,
    } as unknown as InitSupplyDto;
};

const variant = (
    title: string,
    contents: Parameters<typeof variantOf>[1],
    over: Partial<DocumentVariantDto> = {},
): DocumentVariantDto => {
    const base = variantOf(title, contents, {
        contractSpecificationState: undefined,
        withSections: contents.length > 1,
    });
    return { ...base, sets: generalSetsOf(base.rows), ...over };
};

const entriesOf = (dto: InitSupplyDto): Promise<SupplyTimelineEntry[]> =>
    makeService().getTimelineEntries(dto, 'Поставка');

/** Запись без разметки: строки, как их видит человек. */
const linesOf = ({ description }: SupplyTimelineEntry): string[] =>
    description
        .replace(/\[\/?(?:b|color|url)[^\]]*\]/g, '')
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean);

const DEAL_LINES = [
    'АРМ:',
    '• Арм ID: 101',
    'Поставщик:',
    '• ООО «ГСР»',
    'Покупатель:',
    '• Название: ООО «Ромашка»',
    '• ИНН: 2636800000',
    '• Адрес: Ставрополь',
];

describe('записи заявки: один набор с одним комплектом', () => {
    it('заявка без вариантов: одна запись', async () => {
        const entries = await entriesOf(requestOf());

        expect(entries.map(({ key, title }) => [key, title])).toEqual([
            ['main', 'Поставка'],
        ]);
        expect(linesOf(entries[0])).toEqual([
            ...DEAL_LINES,
            'Наименование комплекта:',
            '• ГАРАНТ-Профессионал. Офис, Интернет 3 ОД, Договор Услуг',
            '• Регион: Ставропольский край',
            'Информационные блоки:',
            '• Законодательство России',
            '• Региональное законодательство',
            '• Энциклопедия решений. Налоги',
            'Сумма:',
            '• Всего за 12 мес.: 112 800 руб.',
            '• В месяц: 9 400 руб.',
        ]);
    });

    it('название товара в две строки остаётся одним, скобки в нём разметкой не становятся', async () => {
        const { items } = garantSet([OFFICE]);
        const named = items.map(item =>
            item.code === NAME_CODE
                ? { ...item, value: 'Гарант-Мастер [2]\n, Интернет 3 ОД \n' }
                : item,
        );

        const [main] = await entriesOf(
            requestOf({ contractSpecificationState: { items: named } }),
        );

        expect(linesOf(main)).toContain(
            '• Гарант-Мастер (2), Интернет 3 ОД, Договор Услуг',
        );
    });

    it('один вариант: та же запись, прочитанная из него', async () => {
        const [plain] = await entriesOf(requestOf());

        const entries = await entriesOf(
            requestOf({
                variants: [
                    variant(OFFICE.title, [OFFICE], { variantSmartId: 9001 }),
                ],
            }),
        );

        expect(entries).toEqual([plain]);
    });
});

describe('записи заявки: набор из нескольких комплектов', () => {
    it('общая запись с товарами и суммой, на каждый комплект своя с его наполнением', async () => {
        const entries = await entriesOf(
            requestOf({
                variants: [
                    variant('Холдинг', [OFFICE, JURIST, LEGAL_TECH], {
                        variantSmartId: 9001,
                    }),
                ],
            }),
        );

        expect(entries.map(({ key, title }) => [key, title])).toEqual([
            ['main', 'Поставка'],
            ['v9001-c1', 'Поставка. Комплект: ГАРАНТ-Профессионал. Офис'],
            ['v9001-c2', 'Поставка. Комплект: ГАРАНТ-Профессионал. Юрист'],
            ['v9001-c3', 'Поставка. Комплект: ГАРАНТ-Профессионал. Legal Tech'],
        ]);
        expect(linesOf(entries[0])).toEqual([
            ...DEAL_LINES,
            'Наименование комплекта:',
            '• ГАРАНТ-Профессионал. Офис + ГАРАНТ-Профессионал. Юрист + ГАРАНТ-Профессионал. Legal Tech, Договор Услуг',
            '• Регион: Ставропольский край',
            'Товары:',
            '• ГАРАНТ-Профессионал. Офис, Интернет 3 ОД, 12 Месяц: 112 800 руб.',
            '• ГАРАНТ-Профессионал. Юрист, Интернет 5 ОД, 12 Месяц: 141 600 руб.',
            '• ГАРАНТ-Профессионал. Legal Tech, Интернет 5 ОД, 12 Месяц: 74 400 руб.',
            'Сумма:',
            '• Всего за 12 мес.: 328 800 руб.',
            '• В месяц: 27 400 руб.',
        ]);
        expect(linesOf(entries[1])).toEqual([
            'Наименование комплекта:',
            '• ГАРАНТ-Профессионал. Офис, Интернет 3 ОД, Договор Услуг',
            'Информационные блоки:',
            '• Законодательство России',
            '• Региональное законодательство',
            '• Энциклопедия решений. Налоги',
        ]);
        expect(linesOf(entries[2])).toEqual([
            'Наименование комплекта:',
            '• ГАРАНТ-Профессионал. Юрист, Интернет 5 ОД, Договор Услуг',
            'ПК/ГЛ:',
            '• Горячая линия',
            'Информационные блоки:',
            '• Законодательство России',
            '• Судебная практика',
        ]);
        expect(linesOf(entries[3])).toEqual([
            'Наименование комплекта:',
            '• ГАРАНТ-Профессионал. Legal Tech, Интернет 5 ОД, Договор Услуг',
            'Информационные блоки:',
            '• Законодательство России',
            'Другие сервисы:',
            '• СТАР. Пакет «Старт»',
            'LegalTech:',
            '• Сутяжник',
            '• Конструктор правовых документов',
        ]);
    });

    it('поставка у комплектов одна: она стоит и в названии набора', async () => {
        const [main] = await entriesOf(
            requestOf({
                variants: [variant('Холдинг', [JURIST, LEGAL_TECH])],
            }),
        );

        expect(linesOf(main)).toContain(
            '• ГАРАНТ-Профессионал. Юрист + ГАРАНТ-Профессионал. Legal Tech, Интернет 5 ОД, Договор Услуг',
        );
    });

    it('сборка сделки без вариантов: набор называют его комплекты', async () => {
        const entries = await entriesOf(
            requestOf({ variants: [variant('', [OFFICE, JURIST])] }),
        );

        expect(entries.map(({ key, title }) => [key, title])).toEqual([
            ['main', 'Поставка'],
            ['n1-c1', 'Поставка. Комплект: ГАРАНТ-Профессионал. Офис'],
            ['n1-c2', 'Поставка. Комплект: ГАРАНТ-Профессионал. Юрист'],
        ]);
        expect(linesOf(entries[0])).toEqual([
            ...DEAL_LINES,
            'Наименование комплекта:',
            '• ГАРАНТ-Профессионал. Офис + ГАРАНТ-Профессионал. Юрист, Договор Услуг',
            '• Регион: Ставропольский край',
            'Товары:',
            '• ГАРАНТ-Профессионал. Офис, Интернет 3 ОД, 12 Месяц: 112 800 руб.',
            '• ГАРАНТ-Профессионал. Юрист, Интернет 5 ОД, 12 Месяц: 141 600 руб.',
            'Сумма:',
            '• Всего за 12 мес.: 254 400 руб.',
            '• В месяц: 21 200 руб.',
        ]);
    });

    it('Legal Tech комплекта пришёл с делением: бесплатный и платный отдельно', async () => {
        const holding = variant('Холдинг', [OFFICE, LEGAL_TECH]);
        holding.complects![1].lt = {
            freePacket: 'Legal Tech. Малый пакет',
            freeServices: ['Конструктор правовых документов'],
            paidPacket: 'Legal Tech. Средний пакет',
            paidServices: ['Сутяжник'],
        };

        const entries = await entriesOf(requestOf({ variants: [holding] }));

        const lines = linesOf(entries[2]);
        expect(lines).toEqual(
            expect.arrayContaining([
                'Бесплатный LegalTech:',
                '• Legal Tech. Малый пакет',
                '◦ Конструктор правовых документов',
                'Платный LegalTech:',
                '• Legal Tech. Средний пакет',
                '◦ Сутяжник',
            ]),
        );
        expect(lines).not.toContain('LegalTech:');
    });

    it('Legal Tech пришёл только на весь набор (прежний фронт): он в общей записи, у комплектов его нет', async () => {
        const holding = variant('Холдинг', [OFFICE, LEGAL_TECH], {
            lt: {
                freePacket: 'Legal Tech. Малый пакет',
                freeServices: ['Конструктор правовых документов'],
                paidPacket: 'Legal Tech. Средний пакет',
                paidServices: ['Сутяжник'],
            },
        });

        const [main, ...complects] = await entriesOf(
            requestOf({ variants: [holding] }),
        );

        expect(linesOf(main)).toEqual(
            expect.arrayContaining([
                'Бесплатный LegalTech:',
                '• Legal Tech. Малый пакет',
                '◦ Конструктор правовых документов',
                'Платный LegalTech:',
                '• Legal Tech. Средний пакет',
                '◦ Сутяжник',
            ]),
        );
        expect(complects).toHaveLength(2);
        for (const entry of complects) {
            expect(entry.description).not.toMatch(/LegalTech|Сутяжник/);
        }
    });

    it('набор свёрнут в одну строку: товары видны, цен по ним нет', async () => {
        const holding = variant('Холдинг', [OFFICE, JURIST]);
        holding.sets = generalSetsOf(holding.rows, true);
        holding.rows = [holding.total];

        const [main] = await entriesOf(requestOf({ variants: [holding] }));

        expect(linesOf(main)).toEqual(
            expect.arrayContaining([
                '• ГАРАНТ-Профессионал. Офис, Интернет 3 ОД, 12 Месяц',
                '• ГАРАНТ-Профессионал. Юрист, Интернет 5 ОД, 12 Месяц',
                '• Всего за 12 мес.: 254 400 руб.',
            ]),
        );
    });
});

describe('записи заявки: прежний фронт', () => {
    it('его тело проходит проверку, и в ленте видны все варианты и комплекты', async () => {
        const dto = (await createGlobalValidationPipe().transform(
            prevFrontRequest(),
            { type: 'body', metatype: InitSupplyDto },
        )) as InitSupplyDto;

        const entries = await entriesOf(dto);

        expect(entries.map(({ key, title }) => [key, title])).toEqual([
            ['main', 'Поставка'],
            ['v9001', 'Поставка: Головной офис'],
            ['v9001-c1', 'Поставка: Головной офис. Комплект: Гарант-Бухгалтер'],
            ['v9001-c2', 'Поставка: Головной офис. Комплект: Гарант-Юрист'],
            ['v9002', 'Поставка: Филиал'],
        ]);
        const [main, office, accountant, lawyer, branch] = entries.map(linesOf);
        expect(main).toEqual(
            expect.arrayContaining([
                'Варианты в заявке (2):',
                expect.stringContaining('Головной офис'),
                expect.stringContaining('Филиал'),
            ]),
        );
        // Legal Tech пришёл на весь вариант: он в его записи, у комплектов его нет
        expect(office).toEqual(
            expect.arrayContaining([
                'Бесплатный LegalTech:',
                'Платный LegalTech:',
            ]),
        );
        expect(accountant).toContain('• Законодательство России');
        expect(lawyer).toContain('• Законодательство Ставропольского края');
        for (const lines of [accountant, lawyer]) {
            expect(lines.join('\n')).not.toMatch(/LegalTech/);
        }
        expect(branch).toContain('Бесплатный LegalTech:');
    });
});

describe('записи заявки: несколько вариантов в одной продаже', () => {
    it('элемент варианта пришёл дважды: у каждого набора своя метка', async () => {
        const office = variant('Головной офис', [OFFICE, JURIST], {
            variantSmartId: 9001,
        });

        const entries = await entriesOf(
            requestOf({ variants: [office, office] }),
        );

        expect(entries.map(({ key }) => key)).toEqual([
            'main',
            'v9001',
            'v9001-c1',
            'v9001-c2',
            'v9001-n2',
            'v9001-n2-c1',
            'v9001-n2-c2',
        ]);
    });

    /** Лицензия на год: одна штука, срок лежит в договоре. */
    const licence = (): DocumentVariantDto => {
        const base = variant('Филиал', [LEGAL_TECH]);
        const rows = base.rows.map(row => ({
            ...row,
            price: { ...row.price, quantity: 1 },
        }));
        return {
            ...base,
            variantSmartId: 9002,
            contractType: CONTRACT_LTYPE.LIC,
            contract: { ...base.contract, prepayment: 12 },
            rows,
            sets: generalSetsOf(rows),
            total: {
                ...base.total,
                price: { ...base.total.price, quantity: 1 },
            },
        };
    };

    it('общая запись со списком вариантов и суммой, дальше варианты и их комплекты', async () => {
        const office = variant('Головной офис', [OFFICE, JURIST], {
            variantSmartId: 9001,
        });

        const entries = await entriesOf(
            requestOf({
                variants: [office, licence()],
                compositionMode: ComplectModeEnum.MULTI_CONTRACT,
            }),
        );

        expect(entries.map(({ key, title }) => [key, title])).toEqual([
            ['main', 'Поставка'],
            ['v9001', 'Поставка: Головной офис'],
            [
                'v9001-c1',
                'Поставка: Головной офис. Комплект: ГАРАНТ-Профессионал. Офис',
            ],
            [
                'v9001-c2',
                'Поставка: Головной офис. Комплект: ГАРАНТ-Профессионал. Юрист',
            ],
            ['v9002', 'Поставка: Филиал'],
        ]);
        expect(linesOf(entries[0])).toEqual([
            ...DEAL_LINES,
            'Варианты в заявке (2):',
            '• Головной офис, Договор Услуг: 254 400 руб.',
            '◦ ГАРАНТ-Профессионал. Офис, Интернет 3 ОД, 12 Месяц: 112 800 руб.',
            '◦ ГАРАНТ-Профессионал. Юрист, Интернет 5 ОД, 12 Месяц: 141 600 руб.',
            '• Филиал, Договор Лицензионный: 74 400 руб.',
            '◦ ГАРАНТ-Профессионал. Legal Tech, Интернет 5 ОД, 1 Месяц: 74 400 руб.',
            'Договор:',
            '• У каждого варианта свой договор',
            'Сумма по всем вариантам:',
            '• Всего за 12 мес.: 328 800 руб.',
            '• В месяц: 27 400 руб.',
        ]);
        // данные клиента стоят один раз, в общей записи
        for (const entry of entries.slice(1)) {
            expect(entry.description).not.toContain('Ромашка');
        }
        // срок лицензии у каждого варианта свой
        expect(entries[1].description).not.toContain('Срок');
        expect(linesOf(entries[4])).toEqual([
            'Наименование комплекта:',
            '• ГАРАНТ-Профессионал. Legal Tech, Интернет 5 ОД, Договор Лицензионный',
            'Информационные блоки:',
            '• Законодательство России',
            'Другие сервисы:',
            '• СТАР. Пакет «Старт»',
            expect.stringMatching(/^Срок/),
            '• Количество лицензий: 1',
            '• Срок действия лицензии: 12 (месяц)',
            'Сумма:',
            '• Всего за 12 мес.: 74 400 руб.',
            '• В месяц: 6 200 руб.',
        ]);
    });

    it('лицензий у вариантов по нескольку: в общей сумме стоит срок без числа штук', async () => {
        const licences = (count: number): DocumentVariantDto => {
            const one = licence();
            return {
                ...one,
                total: {
                    ...one.total,
                    price: {
                        ...one.total.price,
                        quantity: count,
                        sum: 74400 * count,
                    },
                },
            };
        };

        const [main, first] = await entriesOf(
            requestOf({ variants: [licences(4), licences(4)] }),
        );

        expect(linesOf(main).slice(-2)).toEqual([
            '• Всего за 12 мес.: 595 200 руб.',
            '• В месяц: 49 600 руб.',
        ]);
        expect(linesOf(first).slice(-2)).toEqual([
            '• Всего за 4 шт. на 12 мес.: 297 600 руб.',
            '• В месяц: 24 800 руб., за 1 шт.: 6 200 руб.',
        ]);
    });

    it('сроки у вариантов разные: общий срок не пишется', async () => {
        const year = variant('Год', [OFFICE]);
        const half = variant('Полгода', [JURIST]);
        half.total = {
            ...half.total,
            price: { ...half.total.price, quantity: 6, sum: 70800 },
        };

        const [main] = await entriesOf(requestOf({ variants: [year, half] }));

        expect(linesOf(main).slice(-3)).toEqual([
            'Сумма по всем вариантам:',
            '• Всего: 183 600 руб.',
            '• В месяц: 21 200 руб.',
        ]);
    });

    it('регион остаётся у вариантов, собранных для него', async () => {
        const local = variant('Ставрополь', [
            { ...OFFICE, npa: ['Законодательство Ставропольского края'] },
        ]);
        const other = variant('Москва', [OFFICE]);

        const entries = await entriesOf(
            requestOf({
                region: {
                    title: 'Ставропольский край',
                    name: 'stavropol',
                    infoblock: 'Законодательство Ставропольского края',
                } as InitSupplyDto['region'],
                variants: [local, other],
            }),
        );

        const regionLines = entries.map(entry =>
            linesOf(entry).filter(line => line.startsWith('• Регион:')),
        );
        expect(regionLines).toEqual([
            [],
            ['• Регион: Ставропольский край'],
            [],
        ]);
    });

    it('ключи без элемента смарта и без названия: по месту в заявке', async () => {
        const entries = await entriesOf(
            requestOf({
                variants: [variant('', [OFFICE]), variant('', [JURIST])],
            }),
        );

        expect(entries.map(({ key, title }) => [key, title])).toEqual([
            ['main', 'Поставка'],
            ['n1', 'Поставка: Набор 1'],
            ['n2', 'Поставка: Набор 2'],
        ]);
    });
});
