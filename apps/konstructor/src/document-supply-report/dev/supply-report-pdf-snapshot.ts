/**
 * Настоящий рендер PDF-отчёта о поставке на фикстуре: без БД и без сервера.
 * Пишет PDF по вариантам (с блоком реквизитов и без, пустые необязательные
 * поля, длинная таблица, длинные тексты), печатает страницы, размер, время и
 * проверку раскладки.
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
import type { SupplyReportTemplateData } from '../services/data/supply-report-data.service';
import { SupplyReportPdfModelService } from '../direct-pdf/services/supply-report-pdf-model.service';
import { SupplyReportPdfRenderService } from '../direct-pdf/services/supply-report-pdf-render.service';
import { createSupplyReportTemplateDataFixture } from '../__tests__/fixtures/supply-report-dto.fixture';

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

const buildVariants = (): Variant[] => {
    const base = createSupplyReportTemplateDataFixture();
    const row = base.productRows[0];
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
                complect_lt_left: '',
                complect_lt_right: '',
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
                productRows: Array.from({ length: 40 }, (_, index) => ({
                    ...row,
                    productNumber: index + 1,
                })),
                contacts: Array.from({ length: 12 }, () => contact),
            },
        },
        {
            // длинные тексты в полях и примечаниях
            name: 'long-text',
            domain: WITH_RQ,
            data: {
                ...base,
                complect_fields_left: Array.from(
                    { length: 60 },
                    (_, index) => `Информационный блок номер ${index + 1}`,
                ).join('\n'),
                supplyReportItems: {
                    ...base.supplyReportItems,
                    situation_comments: LONG_TEXT.repeat(30),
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
