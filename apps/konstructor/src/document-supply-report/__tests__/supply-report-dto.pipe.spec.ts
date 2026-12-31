import { readFileSync } from 'fs';
import { join } from 'path';
import {
    BadRequestException,
    type Type,
    type ValidationPipe,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import {
    createGlobalValidationPipe,
    GLOBAL_VALIDATION_PIPE_OPTIONS,
} from '@lib/core/bootstrap/global-validation-pipe';
import { DocumentSupplyInitFormDto } from '../dto/document-supply-init-form.dto';
import { DocumentSupplyReportGenerateDto } from '../dto/document-supply-report-generate.dto';
import { DocumentVariantDto } from '../../document-generate/dto/document-variant/document-variant.dto';
import { ProductRowSupplyDto } from '../../document-generate/dto/product-row/product-row.dto';
import { TWO_COMPLECTS } from './fixtures/supply-report-variants.fixture';

/**
 * Тела отчёта о поставке через тот же ValidationPipe, что и в проде.
 *
 * Регрессия: массивы объектов без `@Type` при enableImplicitConversion
 * превращали каждый элемент в Array → init-form отвечал 400
 * «each value in value must be an object» на корректном теле.
 */
type Json = Record<string, unknown>;

/** Что тесты читают и правят в примере тела init-form. */
interface InitFormExample extends Json {
    legalTech: { value: unknown[] };
    consalting: { value: unknown[] };
    star: { value: unknown[]; items: unknown[] };
    documentInfoblocks: { value: unknown[] }[];
    complect: { regions?: unknown };
}

const EXAMPLE_PATH = join(
    __dirname,
    '../dto/suppli-init-form-example.dto.json',
);
const loadInitFormExample = (): InitFormExample =>
    JSON.parse(readFileSync(EXAMPLE_PATH, 'utf8')) as InitFormExample;

const runPipe = async <T>(
    pipe: ValidationPipe,
    body: Json,
    metatype: Type<T>,
): Promise<T> => (await pipe.transform(body, { type: 'body', metatype })) as T;

const errorMessages = async (
    pipe: ValidationPipe,
    body: Json,
    metatype: Type<unknown>,
): Promise<string[]> => {
    try {
        await runPipe(pipe, body, metatype);
        return [];
    } catch (error) {
        expect(error).toBeInstanceOf(BadRequestException);
        const response = (error as BadRequestException).getResponse() as {
            message: string[];
        };
        return response.message;
    }
};

/** Элементы — обычные объекты (или null), сериализация отдаёт ровно то, что пришло. */
const expectPlainObjectsOrNull = (actual: unknown[], expected: unknown[]) => {
    expect(actual).toHaveLength(expected.length);
    actual.forEach(item => {
        expect(Array.isArray(item)).toBe(false);
        expect(typeof item).toBe('object');
    });
    expect(JSON.parse(JSON.stringify(actual))).toEqual(expected);
};

const expectPlainObjects = (actual: unknown[], expected: unknown[]) => {
    actual.forEach(item => expect(item).not.toBeNull());
    expectPlainObjectsOrNull(actual, expected);
};

describe('Отчёт о поставке: тела через глобальный ValidationPipe', () => {
    let pipe: ValidationPipe;

    beforeEach(() => {
        pipe = createGlobalValidationPipe();
    });

    describe('POST init-form', () => {
        it('реальное тело из примера проходит без 400', async () => {
            await expect(
                runPipe(pipe, loadInitFormExample(), DocumentSupplyInitFormDto),
            ).resolves.toBeInstanceOf(DocumentSupplyInitFormDto);
        });

        it('массивы объектов доходят до сервиса без искажений', async () => {
            const source = loadInitFormExample();
            const dto = await runPipe(
                pipe,
                loadInitFormExample(),
                DocumentSupplyInitFormDto,
            );

            expectPlainObjectsOrNull(
                dto.legalTech?.value ?? [],
                source.legalTech.value,
            );
            expectPlainObjectsOrNull(
                dto.consalting.value,
                source.consalting.value,
            );
            expectPlainObjectsOrNull(dto.star.value, source.star.value);
            expectPlainObjectsOrNull(dto.star.items, source.star.items);
            expect(dto.documentInfoblocks).toHaveLength(
                source.documentInfoblocks.length,
            );
            dto.documentInfoblocks?.forEach((block, i) =>
                expectPlainObjectsOrNull(
                    block.value,
                    source.documentInfoblocks[i].value,
                ),
            );
        });

        it.each([
            ['нет поля', undefined],
            ['null', null],
            ['объект', { inComplect: [], noWidth: [] }],
        ])(
            'complect.regions: %s — читается пустым списком, без 400',
            async (_name, regions) => {
                const body = loadInitFormExample();
                if (regions === undefined) delete body.complect.regions;
                else body.complect.regions = regions;

                const dto = await runPipe(
                    pipe,
                    body,
                    DocumentSupplyInitFormDto,
                );
                expect(dto.complect.regions).toEqual([]);
            },
        );

        it('пустые массивы допустимы', async () => {
            const body = loadInitFormExample();
            body.legalTech.value = [];
            body.consalting.value = [];
            body.star.value = [];
            body.star.items = [];

            await expect(
                runPipe(pipe, body, DocumentSupplyInitFormDto),
            ).resolves.toBeInstanceOf(DocumentSupplyInitFormDto);
        });

        it('null-«дыры» в транзитных массивах допустимы (в примере legalTech.value[13..15])', async () => {
            const source = loadInitFormExample();
            expect(source.legalTech.value).toContain(null);

            const body = loadInitFormExample();
            body.star.items = [null, ...body.star.items];
            const dto = await runPipe(pipe, body, DocumentSupplyInitFormDto);

            expectPlainObjectsOrNull(
                dto.legalTech?.value ?? [],
                source.legalTech.value,
            );
            expect(dto.star.items[0]).toBeNull();
        });

        it('элемент-не-объект по-прежнему отклоняется', async () => {
            const body = loadInitFormExample();
            body.legalTech.value = ['строка вместо объекта'];

            const messages = await errorMessages(
                pipe,
                body,
                DocumentSupplyInitFormDto,
            );
            expect(messages).toEqual([
                'legalTech.each value in value must be an object or null',
            ]);
        });
    });

    describe('POST generate-document', () => {
        const arrays = () => ({
            bxContacts: [{ ID: '17', NAME: 'Иван', PHONE: [{ VALUE: '+7' }] }],
            supplyReport: [
                {
                    code: 'contact_name',
                    name: 'Контактное лицо',
                    value: 'Иван',
                },
                { code: 'buh', name: 'Бухгалтер', value: { id: 5 } },
            ],
            products: [{ name: 'Гарант-Офис', number: 1, type: 'garant' }],
        });

        it('bxContacts, supplyReport и products не превращаются в массивы', () => {
            const source = arrays();
            const dto = plainToInstance(
                DocumentSupplyReportGenerateDto,
                arrays(),
                GLOBAL_VALIDATION_PIPE_OPTIONS.transformOptions,
            );

            expectPlainObjects(dto.bxContacts, source.bxContacts);
            expectPlainObjects(dto.supplyReport, source.supplyReport);
            expectPlainObjects(dto.products ?? [], source.products);
        });

        it('variants: строка цены и Legal Tech каждого комплекта доходят до сервиса', async () => {
            const lt = {
                freePacket: 'Малый пакет',
                freeServices: ['Сутяжник'],
                paidPacket: '',
                paidServices: [],
            };
            const [office, jurist] = TWO_COMPLECTS.complects!;
            const body = JSON.parse(
                JSON.stringify({
                    ...TWO_COMPLECTS,
                    complects: [office, { ...jurist, lt }],
                }),
            ) as unknown;

            const variant = (await pipe.transform(body, {
                type: 'body',
                metatype: DocumentVariantDto,
            })) as DocumentVariantDto;
            const dto = plainToInstance(
                DocumentSupplyReportGenerateDto,
                { variants: [body] },
                GLOBAL_VALIDATION_PIPE_OPTIONS.transformOptions,
            );

            expect(dto.variants?.[0]).toBeInstanceOf(DocumentVariantDto);
            expect(
                variant.complects?.map(section => [
                    section.title,
                    section.rowIndex,
                    section.lt?.freeServices,
                ]),
            ).toEqual([
                [office.title, 0, undefined],
                [jurist.title, 1, lt.freeServices],
            ]);
        });

        it('generate: null в supplyReport отклоняется — сервис разбирает элементы', async () => {
            const messages = await errorMessages(
                pipe,
                { ...arrays(), supplyReport: [null] },
                DocumentSupplyReportGenerateDto,
            );
            expect(messages).toContain(
                'each value in supplyReport must be an object',
            );
        });

        it('pipe не ругается на корректные массивы объектов', async () => {
            const messages = await errorMessages(
                pipe,
                arrays(),
                DocumentSupplyReportGenerateDto,
            );
            const aboutArrays = messages.filter(m =>
                /^(bxContacts|supplyReport|products)\b/.test(m),
            );
            expect(aboutArrays).toEqual([]);
        });
    });

    /**
     * supply отчёта — отдельный SupplyReportSupplyDto: обязателен только type.
     * Легаси шлёт сюда объект текущей поставки (state.od.currentOd) без forkp —
     * подпись КП там называется quantityForKp (gsr, 16.11.2026).
     */
    describe('POST generate-document: supply', () => {
        // объект из payload легаси-фронта (длинные тексты укорочены)
        const legacyCurrentOd = () => ({
            contractPropSuppliesQuantity: 1,
            lcontractName: 'Многопользовательская Интернет-версия 1',
            type: 'internet',
            contractPropLoginsQuantity: 'Неограниченно',
            number: 1,
            acontractName: 'Многопользовательская Интернет-версия 1',
            quantityForKp:
                'Интернет версия на 1 одновременный доступ к системе',
            name: 'Интернет 1 ОД',
            coefficient: 1.25,
            contractName: 'В электронном виде…',
            contractProp1: '',
            contractProp2: '',
        });
        const supplyErrors = async (supply: unknown) =>
            (
                await errorMessages(
                    pipe,
                    { supply },
                    DocumentSupplyReportGenerateDto,
                )
            ).filter(m => m.startsWith('supply.') || m.startsWith('supply '));

        it('объект поставки легаси без forkp проходит', async () => {
            expect(await supplyErrors(legacyCurrentOd())).toEqual([]);
        });

        it('новый фронт ({ name, forkp, number, type }) проходит', async () => {
            expect(
                await supplyErrors({
                    name: 'Интернет 1 ОД',
                    forkp: 'Интернет версия на 1 одновременный доступ к системе',
                    number: 1,
                    type: 'internet',
                }),
            ).toEqual([]);
        });

        it('type по-прежнему обязателен — по нему выбирается шаблон', async () => {
            const withoutType: Json = legacyCurrentOd();
            delete withoutType.type;
            expect(await supplyErrors(withoutType)).toEqual([
                'supply.type must be a string',
            ]);
        });

        it('до сервиса доходят только описанные поля; лишнее легаси срезано', () => {
            const dto = plainToInstance(
                DocumentSupplyReportGenerateDto,
                { supply: legacyCurrentOd() },
                GLOBAL_VALIDATION_PIPE_OPTIONS.transformOptions,
            );
            expect(dto.supply.type).toBe('internet');
            expect(dto.supply.name).toBe('Интернет 1 ОД');
        });

        it('общий ProductRowSupplyDto (строки, договор) не ослаблен: forkp обязателен', async () => {
            const messages = await errorMessages(
                pipe,
                { name: 'Интернет 1 ОД', number: 1, type: 'internet' },
                ProductRowSupplyDto,
            );
            expect(messages).toContain('forkp must be a string');
        });
    });
});

/**
 * Формат отчёта: необязательное поле, без него отчёт собирается в Word, как
 * раньше. Старые вызовы поэтому не меняются.
 */
describe('POST generate-document: format', () => {
    const pipe = createGlobalValidationPipe();
    const formatErrors = async (body: Json) =>
        (
            await errorMessages(pipe, body, DocumentSupplyReportGenerateDto)
        ).filter(message => message.startsWith('format'));

    it('поля нет — ошибки про format нет, значение не подставляется', async () => {
        expect(await formatErrors({})).toEqual([]);
        const dto = plainToInstance(
            DocumentSupplyReportGenerateDto,
            {},
            GLOBAL_VALIDATION_PIPE_OPTIONS.transformOptions,
        );
        expect(dto.format).toBeUndefined();
    });

    it('docx и pdf проходят', async () => {
        expect(await formatErrors({ format: 'docx' })).toEqual([]);
        expect(await formatErrors({ format: 'pdf' })).toEqual([]);
    });

    it('другое значение отклоняется', async () => {
        const messages = await formatErrors({ format: 'xlsx' });
        expect(messages).toHaveLength(1);
        expect(messages[0]).toContain('format must be one of the following');
    });
});
