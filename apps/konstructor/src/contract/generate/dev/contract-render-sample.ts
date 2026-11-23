/**
 * Локальный рендер договора на трёх фикстурах — без БД, Битрикса и сервера.
 *
 *   npm run contract:sample -- <путь к template.docx> <папка вывода>
 *
 * Шаблон проходит боевой путь сборки данных: настоящие сервисы расчёта итогов,
 * строк товаров, инфоблоков, реквизитов и шапки, настоящий docxtemplater с теми
 * же опциями. Подменены только хранилище, поставщик, ссылки на файл, дополнение
 * текстами поставок (фикстуры уже несут их) и выбор шаблона (путь из аргумента).
 *
 * Скрипт печатает, какие циклы шаблон содержит (`{#specifications}`,
 * `{#garants}`, `{#products}`), и какие теги остались без данных. Рядом с
 * каждым договором лежит JSON с ключами рендера: по нему пишут теги шаблона.
 * Папка вывода обязана лежать вне репозитория, чтобы DOCX не попал в git.
 *
 * Код выхода 1: договор не собрался или в шаблоне остались теги без данных.
 *
 * Лежит в src (а не в /scripts — тот каталог в .gitignore), в бандл не
 * попадает: webpack собирает только от main.ts.
 */
import { BadRequestException } from '@nestjs/common';
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { isAbsolute, join, relative, resolve } from 'path';
import PizZip from 'pizzip';
import {
    contractRequest,
    garantSet,
    JURIST,
    LEGAL_TECH,
    OFFICE,
    variantOf,
} from '../__tests__/fixtures/contract-request.fixture';
import { createContractService } from '../__tests__/fixtures/contract-service.fixture';
import { ContractGenerateDto } from '../dto/contract-generate.dto';
import { templateCapabilitiesOf } from '../lib/template-capabilities.util';
import {
    ContractGenerateService,
    MissingTagPart,
} from '../services/contract-generate.service';

/** Корень репозитория: от него считается «вне репозитория». */
const REPO_ROOT = resolve(__dirname, '../../../../../..');

interface Scenario {
    file: string;
    title: string;
    request: () => ContractGenerateDto;
}

const SCENARIOS: Scenario[] = [
    {
        file: 'sample-1-one-garant',
        title: 'Один вариант, один Гарант (запрос без complects и variants)',
        request: () => contractRequest(garantSet([OFFICE])),
    },
    {
        file: 'sample-2-three-garants',
        title: 'Один вариант, три Гаранта (Офис + Юрист + Legal Tech), complects',
        request: () =>
            contractRequest(garantSet([OFFICE, JURIST, LEGAL_TECH]), {
                sections: true,
            }),
    },
    {
        file: 'sample-3-three-variants',
        title: 'Три варианта одним договором (variants)',
        request: () =>
            contractRequest(garantSet([OFFICE]), {
                variants: [
                    variantOf('Вариант 1. Офис', [OFFICE]),
                    variantOf('Вариант 2. Офис + Юрист', [OFFICE, JURIST]),
                    variantOf('Вариант 3. Legal Tech', [LEGAL_TECH]),
                ],
            }),
    },
];

/** Подсматривает теги, для которых в данных нет значения. */
class SampleContractService extends ContractGenerateService {
    missing = new Set<string>();

    protected override onMissingTag(part: MissingTagPart): string {
        if (part.value) {
            const kind = part.module === 'loop' ? 'цикл' : 'поле';
            this.missing.add(`${kind} {${part.value}}`);
        }
        return super.onMissingTag(part);
    }
}

const fail = (message: string): never => {
    console.error(message);
    process.exit(2);
};

const isInside = (parent: string, child: string): boolean => {
    const path = relative(parent, child);
    return path === '' || (!path.startsWith('..') && !isAbsolute(path));
};

const readArgs = (): { template: string; outDir: string } => {
    const [template, outDir] = process.argv.slice(2);
    if (!template || !outDir) {
        return fail(
            'Использование: npm run contract:sample -- <путь к template.docx> <папка вывода вне репозитория>',
        );
    }
    const resolvedOut = resolve(outDir);
    if (
        isInside(REPO_ROOT, resolvedOut) ||
        isInside(process.cwd(), resolvedOut)
    ) {
        return fail(
            `Папка вывода ${resolvedOut} лежит внутри репозитория: укажите путь вне его, DOCX в git не добавляются.`,
        );
    }
    return { template: resolve(template), outDir: resolvedOut };
};

const yesNo = (value: boolean): string => (value ? 'да' : 'нет');

const main = async (): Promise<void> => {
    const { template, outDir } = readArgs();
    const templateBuffer = readFileSync(template);
    mkdirSync(outDir, { recursive: true });

    const capabilities = templateCapabilitiesOf(new PizZip(templateBuffer));
    console.log(`Шаблон: ${template}`);
    console.log(
        `Циклы шаблона: {#specifications} — ${yesNo(capabilities.supportsSpecifications)}, ` +
            `{#garants} — ${yesNo(capabilities.supportsGarants)}, ` +
            `{#products} — ${yesNo(capabilities.supportsProductRows)}`,
    );

    let failed = false;
    for (const scenario of SCENARIOS) {
        const docxPath = join(outDir, `${scenario.file}.docx`);
        const service = createContractService(
            {
                storage: {
                    readFile: () => Promise.resolve(templateBuffer),
                    saveFile: (buffer: Buffer) => {
                        writeFileSync(docxPath, buffer);
                        return Promise.resolve(docxPath);
                    },
                },
            },
            SampleContractService,
        ) as SampleContractService;

        console.log(`\n${scenario.title}`);
        try {
            const { result } = await service.generateContractFile(
                scenario.request(),
            );
            const jsonPath = join(outDir, `${scenario.file}.data.json`);
            writeFileSync(
                jsonPath,
                JSON.stringify(result.data, null, 2),
                'utf8',
            );
            const { data } = result;
            console.log(
                `  документ: ${docxPath}\n` +
                    `  данные:   ${jsonPath}\n` +
                    `  спецификаций: ${data.specifications_count}, Гарантов: ${data.garants.length}, строк товара: ${data.products.length}`,
            );
            if (service.missing.size) {
                failed = true;
                console.log(
                    `  теги без данных (${service.missing.size}): ${[...service.missing].join(', ')}`,
                );
            } else {
                console.log('  теги без данных: нет');
            }
        } catch (error) {
            if (
                error instanceof BadRequestException &&
                scenario.file === 'sample-3-three-variants' &&
                !capabilities.supportsSpecifications
            ) {
                console.log(`  пропущено: ${error.message}`);
                continue;
            }
            failed = true;
            console.error(
                `  ошибка: ${error instanceof Error ? error.message : String(error)}`,
            );
        }
    }

    process.exitCode = failed ? 1 : 0;
};

main().catch(error => {
    console.error(error);
    process.exit(1);
});
