import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';
import { ContractGarantSectionDto } from '@app/konstructor/document-generate/dto/complect/contract-garant-section.dto';
import { OfferComplectSectionDto } from '@app/konstructor/document-generate/dto/complect/offer-complect-section.dto';
import { DocumentVariantDto } from '@app/konstructor/document-generate/dto/document-variant/document-variant.dto';
import { ContractGenerateDto } from '../dto/contract-generate.dto';
import {
    contractRequest,
    garantSet,
    JURIST,
    OFFICE,
    variantOf,
} from './fixtures/contract-request.fixture';

/**
 * Глобальный ValidationPipe работает с whitelist: поле без декораторов молча
 * срезается. Новые поля запроса договора обязаны дойти до сервиса.
 */
const flatten = (errors: ValidationError[], prefix = ''): string[] =>
    errors.flatMap(error => {
        const path = prefix ? `${prefix}.${error.property}` : error.property;
        return [
            ...(error.constraints ? [path] : []),
            ...flatten(error.children ?? [], path),
        ];
    });

type Constructor<T> = new () => T;

/** Как в bootstrap-app: неявные преобразования и whitelist. */
const check = async <T extends object>(type: Constructor<T>, body: object) => {
    const dto = plainToInstance(type, body, {
        enableImplicitConversion: true,
    });
    const errors = await validate(dto, {
        whitelist: true,
        forbidUnknownValues: false,
    });
    return { dto, paths: flatten(errors) };
};

/** Тело запроса как по сети: объекты фикстур без классов. */
const wire = <T>(value: T): object =>
    JSON.parse(JSON.stringify(value)) as object;

const set = garantSet([OFFICE, JURIST]);

describe('ContractGenerateDto: разделы по Гарантам и варианты', () => {
    it('запрос без complects и variants остаётся допустимым', async () => {
        const { dto, paths } = await check(
            ContractGenerateDto,
            wire(contractRequest(set)),
        );

        expect(
            paths.filter(path => /^(complects|variants)/.test(path)),
        ).toEqual([]);
        expect(dto.complects).toBeUndefined();
        expect(dto.variants).toBeUndefined();
    });

    it('complects не срезаются whitelist и приводятся к ContractGarantSectionDto с rowIndex', async () => {
        const { dto, paths } = await check(
            ContractGenerateDto,
            wire(contractRequest(set, { sections: true })),
        );

        expect(paths.filter(path => path.startsWith('complects'))).toEqual([]);
        expect(dto.complects).toHaveLength(2);
        expect(dto.complects?.[0]).toBeInstanceOf(ContractGarantSectionDto);
        expect(dto.complects?.[0].title).toBe(OFFICE.title);
        expect(dto.complects?.[0].rowIndex).toBe(0);
        expect(dto.complects?.[1].rowIndex).toBe(1);
    });

    it('rowIndex необязателен: раздел без индекса допустим', async () => {
        const { dto, paths } = await check(ContractGenerateDto, {
            ...wire(contractRequest(set)),
            complects: [{ title: 'Офис', complect: [] }],
        });

        expect(paths.filter(path => path.startsWith('complects'))).toEqual([]);
        expect(dto.complects?.[0].rowIndex).toBeUndefined();
    });

    it.each([
        ['отрицательный', -1],
        ['дробный', 1.5],
    ])('rowIndex %s — ошибка с путём до поля', async (_name, rowIndex) => {
        const { paths } = await check(ContractGenerateDto, {
            ...wire(contractRequest(set)),
            complects: [{ title: 'Офис', complect: [], rowIndex }],
        });

        expect(paths).toContain('complects.0.rowIndex');
    });

    it('у раздела нет названия — ошибка с путём до поля', async () => {
        const { paths } = await check(ContractGenerateDto, {
            ...wire(contractRequest(set)),
            complects: [{ complect: [] }],
        });

        expect(paths).toContain('complects.0.title');
    });

    it('variants приводятся к DocumentVariantDto вместе с разделами, rowIndex и регионами варианта', async () => {
        const variant = {
            ...wire(variantOf('Вариант 1', [OFFICE, JURIST])),
            regions: { inComplect: [], favorite: [], noWidth: [] },
        };
        const { dto, paths } = await check(ContractGenerateDto, {
            ...wire(contractRequest(set)),
            variants: [variant, wire(variantOf('Вариант 2', [OFFICE]))],
        });

        expect(paths.filter(path => path.startsWith('variants'))).toEqual([]);
        expect(dto.variants).toHaveLength(2);
        expect(dto.variants?.[0]).toBeInstanceOf(DocumentVariantDto);
        const section = dto.variants?.[0].complects?.[1];
        expect(section).toBeInstanceOf(OfferComplectSectionDto);
        expect(section?.rowIndex).toBe(1);
        expect(dto.variants?.[0].regions?.inComplect).toEqual([]);
    });

    it('variants не список — ошибка', async () => {
        const { paths } = await check(ContractGenerateDto, {
            ...wire(contractRequest(set)),
            variants: 'не список',
        });

        expect(paths).toContain('variants');
    });

    it('вариант без названия — ошибка с путём до поля', async () => {
        const broken = wire(variantOf('x', [OFFICE])) as Record<
            string,
            unknown
        >;
        delete broken.title;
        const { paths } = await check(ContractGenerateDto, {
            ...wire(contractRequest(set)),
            variants: [broken],
        });

        expect(paths).toContain('variants.0.title');
    });

    it('в Swagger новые поля необязательные и описаны по-русски', () => {
        for (const property of ['complects', 'variants']) {
            const meta: unknown = Reflect.getMetadata(
                'swagger/apiModelProperties',
                ContractGenerateDto.prototype,
                property,
            );
            expect(meta).toMatchObject({ required: false });
            expect(JSON.stringify(meta)).toMatch(/"description":"[^"]*[а-яё]/i);
        }
        const rowIndex: unknown = Reflect.getMetadata(
            'swagger/apiModelProperties',
            ContractGarantSectionDto.prototype,
            'rowIndex',
        );
        expect(rowIndex).toMatchObject({ required: false });
    });
});
