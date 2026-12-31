/**
 * Сборка Word-шаблонов отчёта о поставке и примера готового документа —
 * настоящим кодом сборки (`SupplyReportTemplateService`), без БД и без
 * сервера. Данные — вымышленный клиент (`createSupplyReportTemplateDataFixture`),
 * хранилище подменено памятью.
 *
 *   npm run supply-report-template:build -- --out tmp/supply-report
 *
 * Пишет в каталог:
 *   sales_report.docx                  общий шаблон (все поля)
 *   sales_report_april-garant.docx     портальный шаблон april-garant
 *   пример-отчета.docx                 общий шаблон на тестовых данных
 *   пример-отчета_april-garant.docx    портальный шаблон на тестовых данных
 *   пример-отчета_варианты.docx        общий шаблон, варианты и комплекты
 *
 * Печатает проверки: метки прежних шаблонов на месте, в собранном документе
 * не осталось тегов, «undefined» и «[object Object]».
 * Лежит в src: каталог /scripts в .gitignore. В бандл не попадает: webpack
 * собирает только от main.ts.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';
import type { StorageService } from '@lib/core/storage';
import { SupplyReportTemplateService } from '../services/template/supply-report-template.service';
import { createSupplyReportTemplateDataFixture } from '../__tests__/fixtures/supply-report-dto.fixture';
import {
    LICENCE_VARIANT,
    TWO_COMPLECTS,
} from '../__tests__/fixtures/supply-report-variants.fixture';
import {
    buildSupplyReportTemplate,
    COMMON_ONLY_TAGS,
    SupplyReportTemplateVariant,
} from '../template-builder/supply-report-template.builder';
import {
    LEGACY_APRIL_GARANT_TEMPLATE_TAGS,
    LEGACY_COMMON_TEMPLATE_TAGS,
    listTemplateTags,
    readDocumentText,
} from '../template-builder/supply-report-template.tags';

const readOutDir = (): string => {
    const index = process.argv.indexOf('--out');
    const value = index >= 0 ? process.argv[index + 1] : undefined;
    return resolve(value ?? 'tmp/supply-report');
};

interface VariantSpec {
    variant: SupplyReportTemplateVariant;
    templateFile: string;
    exampleFile: string;
    legacyTags: readonly string[];
    /** Чем отличается запрос примера от общей фикстуры. */
    request?: Record<string, unknown>;
}

const VARIANTS: VariantSpec[] = [
    {
        variant: 'common',
        templateFile: 'sales_report.docx',
        exampleFile: 'пример-отчета.docx',
        legacyTags: LEGACY_COMMON_TEMPLATE_TAGS,
    },
    {
        variant: 'april-garant',
        templateFile: 'sales_report_april-garant.docx',
        exampleFile: 'пример-отчета_april-garant.docx',
        legacyTags: LEGACY_APRIL_GARANT_TEMPLATE_TAGS,
    },
    {
        variant: 'common',
        templateFile: 'sales_report.docx',
        exampleFile: 'пример-отчета_варианты.docx',
        legacyTags: LEGACY_COMMON_TEMPLATE_TAGS,
        request: { variants: [TWO_COMPLECTS, LICENCE_VARIANT] },
    },
];

/** Хранилище в памяти: шаблон читается по метке варианта, готовый файл пишется в каталог. */
const memoryStorage = (
    templates: Map<string, Buffer>,
    outDir: string,
    exampleFile: { name: string },
): StorageService =>
    ({
        readFile: (path: string) => {
            const buffer = templates.get(path);
            if (!buffer)
                return Promise.reject(new Error(`Нет шаблона ${path}`));
            return Promise.resolve(buffer);
        },
        saveFile: (buffer: Buffer) => {
            const target = join(outDir, exampleFile.name);
            writeFileSync(target, buffer);
            return Promise.resolve(target);
        },
    }) as unknown as StorageService;

/** Что осталось в собранном документе после подстановки. */
const findLeftovers = (text: string): string[] => {
    const problems: string[] = [];
    if (/\$\{|\{[#/^]?[A-Za-z_]+\}/u.test(text)) {
        problems.push('остались теги шаблона');
    }
    if (text.includes('undefined')) problems.push('есть «undefined»');
    if (text.includes('[object')) problems.push('есть «[object …]»');
    return problems;
};

const main = async (): Promise<void> => {
    const outDir = readOutDir();
    mkdirSync(outDir, { recursive: true });
    let problems = 0;

    for (const spec of VARIANTS) {
        const template = await buildSupplyReportTemplate(spec.variant);
        writeFileSync(join(outDir, spec.templateFile), template);

        const tags = listTemplateTags(template);
        const lost = spec.legacyTags.filter(name => !tags.includes(name));
        const added = tags.filter(name => !spec.legacyTags.includes(name));
        console.log(
            `${spec.variant}: ${tags.length} меток в новом шаблоне, ${spec.legacyTags.length} в прежнем`,
        );
        console.log(
            lost.length
                ? `  ПОТЕРЯНЫ: ${lost.join(', ')}`
                : '  потерянных меток нет',
        );
        if (added.length) console.log(`  новые: ${added.join(', ')}`);
        problems += lost.length;

        const exampleFile = { name: spec.exampleFile };
        const templates = new Map([[spec.variant, template]]);
        const service = new SupplyReportTemplateService(
            memoryStorage(templates, outDir, exampleFile),
        );
        const { filePath } = await service.createWordDocument(
            createSupplyReportTemplateDataFixture(spec.request),
            'april-garant.bitrix24.ru',
            7,
            spec.variant,
        );

        const text = readDocumentText(readFileSync(filePath));
        const leftovers = findLeftovers(text);
        problems += leftovers.length;
        console.log(
            leftovers.length
                ? `  пример: ${leftovers.join('; ')}`
                : `  пример собран, тегов и «undefined» нет → ${filePath}`,
        );
    }

    console.log(
        `\nМетки только общего шаблона (в портальном их не было): ${COMMON_ONLY_TAGS.join(', ')}`,
    );
    console.log(problems ? `Проблем: ${problems}` : 'Проблем нет');
    process.exitCode = problems ? 1 : 0;
};

main().catch(error => {
    console.error(error);
    process.exit(1);
});
