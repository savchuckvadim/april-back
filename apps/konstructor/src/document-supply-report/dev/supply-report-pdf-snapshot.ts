/**
 * Настоящий рендер PDF-отчёта о поставке на фикстуре: без БД и без сервера.
 * Пишет PDF по вариантам (с блоком реквизитов и без, пустые необязательные
 * поля, длинная таблица, длинные тексты, верхний ряд с длинными значениями и
 * с переносом колонки на следующий лист, набор из двух комплектов, несколько
 * вариантов), печатает страницы, размер, время и проверку раскладки.
 *
 *   npm run supply-report-pdf:snapshot -- --out tmp/supply-report-pdf
 *
 * Текст готового PDF смотрят через `pdftotext -layout`. Под jest
 * @react-pdf/renderer (ESM-only) не грузится, поэтому реальный рендер
 * проверяется этим скриптом, а логика шаблона — юнит-тестами.
 * Лежит в src: каталог /scripts в .gitignore. В бандл не попадает: webpack
 * собирает только от main.ts.
 */
import { mkdirSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';
import { PDFDocument } from 'pdf-lib';
import {
    auditLayout,
    formatAudit,
} from '@app/konstructor/offer-pdf/dev/layout-audit';
import type { SupplyReportSetData } from '../lib/supply-report-set.util';
import type { SupplyReportTemplateData } from '../services/data/supply-report-data.service';
import { SupplyReportPdfModelService } from '../direct-pdf/services/supply-report-pdf-model.service';
import { SupplyReportPdfRenderService } from '../direct-pdf/services/supply-report-pdf-render.service';
import { createSupplyReportTemplateDataFixture } from '../__tests__/fixtures/supply-report-dto.fixture';
import {
    LICENCE_VARIANT,
    TWO_COMPLECTS,
} from '../__tests__/fixtures/supply-report-variants.fixture';

const readOutDir = (): string => {
    const index = process.argv.indexOf('--out');
    const value = index >= 0 ? process.argv[index + 1] : undefined;
    return resolve(value ?? 'tmp/supply-report-pdf');
};

interface Variant {
    name: string;
    domain: string;
    data: SupplyReportTemplateData;
}

const WITH_RQ = 'april-garant.bitrix24.ru';
const WITHOUT_RQ = 'gsr.bitrix24.ru';

const LONG_TEXT =
    'Клиент просит установить справочник до начала отчётного периода, согласовать удалённое подключение для двух рабочих мест и передать логины на почту бухгалтера. ';

/** Длинные значения верхнего ряда: названия, период, адреса без пробелов. */
const longTopRow = (
    base: SupplyReportTemplateData,
): SupplyReportTemplateData => ({
    ...base,
    client_company_name:
        'Федеральное государственное бюджетное образовательное учреждение высшего образования «Южно-Российский государственный технический университет имени Образцова»',
    provider_fullname:
        'Общество с ограниченной ответственностью «Гарант-Сервис-Регионы-Северо-Запад»',
    region: 'Ханты-Мансийский автономный округ — Югра',
    contract_start: '30 декабря 2026 г.',
    contract_end: '29 декабря 2027 г.',
    present_period:
        'Период в подарок с 30 декабря 2027 г. по 29 февраля 2028 г.',
    companyItems: {
        ...base.companyItems,
        supply_information:
            'Доступ уже открыт: https://online.example.test/crm/company/details/99325/documents/contract-2026-12-30.pdf',
    },
    dealItems: {
        ...base.dealItems,
        manager_op:
            'Константинопольская-Верхнеудинская Александра Константиновна',
    },
    supplyReportItems: {
        ...base.supplyReportItems,
        contract_number:
            'ГС-2026/12-30/ИНТЕРНЕТ-ПРОКСИМА-ЮФО-000123456789 от 30.12.2026',
    },
});

/** Тот же отчёт с изменённым набором: товарами или наполнением. */
const withSet = (
    base: SupplyReportTemplateData,
    change: (set: SupplyReportSetData) => Partial<SupplyReportSetData>,
): Pick<SupplyReportTemplateData, 'sets'> => ({
    sets: base.sets.map(set => ({ ...set, ...change(set) })),
});

/** Строки таблицы товаров подряд: проверка переноса на следующие листы. */
const manyRows = ({ rows }: SupplyReportSetData, length: number) =>
    Array.from({ length }, (_, index) => ({
        ...rows[0],
        productNumber: index + 1,
    }));

const buildVariants = (): Variant[] => {
    const base = createSupplyReportTemplateDataFixture();
    const several = createSupplyReportTemplateDataFixture({
        variants: [TWO_COMPLECTS, LICENCE_VARIANT],
    });
    const contact = base.contacts[0];

    return [
        { name: 'full', domain: WITH_RQ, data: base },
        { name: 'no-rq', domain: WITHOUT_RQ, data: base },
        {
            // ни одного необязательного поля, ни контактов, ни LT
            name: 'sparse',
            domain: WITHOUT_RQ,
            data: {
                ...base,
                client_company_primary_address: '',
                garant_client_assigned_name: undefined,
                garant_client_assigned_phone: undefined,
                email_garant: undefined,
                present_period: '',
                ...withSet(base, ({ contents }) => ({
                    contents: contents.map(content => ({
                        ...content,
                        ltFree: '',
                        ltPaid: '',
                    })),
                })),
                contacts: [],
                companyItems: {},
                dealItems: {},
                supplyReportItems: {},
                totalData: { ...base.totalData, total_product_name: '' },
            },
        },
        {
            // длинная таблица: перенос на следующие листы
            name: 'many-rows',
            domain: WITH_RQ,
            data: {
                ...base,
                ...withSet(base, set => ({ rows: manyRows(set, 40) })),
                contacts: Array.from({ length: 12 }, () => contact),
            },
        },
        {
            // длинные тексты в полях и примечаниях
            name: 'long-text',
            domain: WITH_RQ,
            data: {
                ...base,
                ...withSet(base, ({ contents }) => ({
                    contents: contents.map(content => ({
                        ...content,
                        iblocks: Array.from(
                            { length: 60 },
                            (_, index) =>
                                `Информационный блок номер ${index + 1}`,
                        ).join('\n'),
                    })),
                })),
                supplyReportItems: {
                    ...base.supplyReportItems,
                    situation_comments: LONG_TEXT.repeat(30),
                },
            },
        },
        {
            // набор из двух комплектов: наполнение каждого своим разделом
            name: 'two-complects',
            domain: WITHOUT_RQ,
            data: createSupplyReportTemplateDataFixture({
                variants: [TWO_COMPLECTS],
            }),
        },
        {
            // варианты: товары под названием своего варианта
            name: 'several-variants',
            domain: WITHOUT_RQ,
            data: several,
        },
        {
            // подзаголовок варианта не остаётся внизу листа без товара
            name: 'several-variants-long',
            domain: WITHOUT_RQ,
            data: {
                ...several,
                ...withSet(several, set => ({ rows: manyRows(set, 14) })),
            },
        },
        {
            // верхний ряд: длинные значения переносятся внутри своей колонки
            name: 'top-row-long',
            domain: WITH_RQ,
            data: longTopRow(base),
        },
        {
            // верхний ряд: левая колонка выше листа, правая помещается
            name: 'top-row-left-split',
            domain: WITH_RQ,
            data: {
                ...base,
                companyItems: {
                    ...base.companyItems,
                    supply_information: LONG_TEXT.repeat(14),
                },
            },
        },
        {
            // верхний ряд: правая колонка выше листа, левая помещается
            name: 'top-row-right-split',
            domain: WITHOUT_RQ,
            data: {
                ...base,
                supplyReportItems: {
                    ...base.supplyReportItems,
                    contract_number: LONG_TEXT.repeat(14),
                },
            },
        },
    ];
};

const main = async (): Promise<void> => {
    const outDir = readOutDir();
    mkdirSync(outDir, { recursive: true });
    const models = new SupplyReportPdfModelService();
    const renderer = new SupplyReportPdfRenderService();
    let problems = 0;

    for (const variant of buildVariants()) {
        const model = models.build(variant.data, variant.domain);
        const result = await renderer.render(model);
        const pages = (await PDFDocument.load(result.buffer)).getPageCount();
        const file = join(outDir, `report-${variant.name}.pdf`);
        writeFileSync(file, result.buffer);
        const audit = auditLayout(result.layout);
        problems += audit.issues.length;
        console.log(
            `${variant.name}: ${pages} стр., ${result.buffer.length} байт, ${result.durationMs} мс → ${file}`,
        );
        console.log(formatAudit(variant.name, audit));
    }

    console.log(problems ? `\nПроблем: ${problems}` : '\nПроблем нет');
    process.exitCode = problems ? 1 : 0;
};

main().catch(error => {
    console.error(error);
    process.exit(1);
});
