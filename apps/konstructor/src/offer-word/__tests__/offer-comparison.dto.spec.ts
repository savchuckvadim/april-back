import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';
import {
    ComplectDto,
    OfferComparisonSideDto,
    ProductRowDto,
} from '@app/konstructor/document-generate';
import { DocumentVariantDto } from '@app/konstructor/document-generate/dto/document-variant/document-variant.dto';
import { OfferPdfGenerateDto } from '../../offer-pdf/dto/offer-pdf-generate.dto';
import { OfferWordByTemplateGenerateDto } from '../dto/offer-word-generate-request.dto';
import { OfferWordPdfPreviewRequestDto } from '../dto/offer-word-pdf-preview-request.dto';
import { OfferWordMultiGenerateDto } from '../multi/dto/offer-word-multi-generate.dto';

/**
 * Две стороны таблицы сравнения (`complectsComparison`) доходят до сервиса в
 * запросе Word, PDF, превью и в каждом варианте: поле без декораторов срезал бы
 * whitelist. Сторон ровно две, запрос без поля остаётся допустимым.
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
interface ComparisonRequest {
    complectsComparison?: OfferComparisonSideDto[];
}

/** Как в bootstrap-app: неявные преобразования и whitelist; пути ошибок — только по полю сравнения */
const check = async (type: Constructor<object>, body: object) => {
    const dto = plainToInstance(type, body, {
        enableImplicitConversion: true,
    });
    const errors = await validate(dto, {
        whitelist: true,
        forbidUnknownValues: false,
    });
    const typed: ComparisonRequest = dto;
    return {
        sides: typed.complectsComparison,
        paths: flatten(errors).filter(path =>
            path.startsWith('complectsComparison'),
        ),
    };
};

const sideBody = (title: string, over: object = {}) => ({
    title,
    supplyName: 'Интернет 1 ОД',
    complect: [
        {
            groupsName: 'Нормативно-правовые акты',
            type: 'npa',
            value: [
                { name: 'Законодательство России', checked: true, weight: 1 },
            ],
        },
    ],
    ...over,
});

const REQUESTS: Array<[string, Constructor<object>]> = [
    ['базовый запрос КП', OfferWordByTemplateGenerateDto],
    ['запрос PDF-КП', OfferPdfGenerateDto],
    ['запрос превью Word-КП', OfferWordPdfPreviewRequestDto],
    ['запрос КП v2', OfferWordMultiGenerateDto],
    ['вариант комплекта', DocumentVariantDto],
];

describe.each(REQUESTS)('%s: сравнение двух наполнений', (_name, type) => {
    it('без поля запрос допустим: таблицы нет', async () => {
        const { sides, paths } = await check(type, {});

        expect(paths).toEqual([]);
        expect(sides).toBeUndefined();
    });

    it('две стороны не срезаются whitelist и приводятся к своим классам', async () => {
        const { sides, paths } = await check(type, {
            complectsComparison: [
                sideBody('ГАРАНТ-Офис'),
                sideBody('ГАРАНТ-Юрист'),
            ],
        });

        expect(paths).toEqual([]);
        expect(sides).toHaveLength(2);
        const [left] = sides ?? [];
        expect(left).toBeInstanceOf(OfferComparisonSideDto);
        expect(left.title).toBe('ГАРАНТ-Офис');
        expect(left.supplyName).toBe('Интернет 1 ОД');
        expect(left.complect[0]).toBeInstanceOf(ComplectDto);
        expect(left.total).toBeUndefined();
    });

    it.each([
        ['ни одной', []],
        ['одна', [sideBody('ГАРАНТ-Офис')]],
        ['три', ['а', 'б', 'в'].map(title => sideBody(title))],
    ])('сторон должно быть две: %s — ошибка', async (_case, sides) => {
        const { paths } = await check(type, { complectsComparison: sides });

        expect(paths).toEqual(['complectsComparison']);
    });

    it('сторона без названия — ошибка у этой стороны', async () => {
        const { paths } = await check(type, {
            complectsComparison: [
                sideBody('ГАРАНТ-Офис'),
                sideBody('', { title: undefined }),
            ],
        });

        expect(paths).toEqual(['complectsComparison.1.title']);
    });

    it('итог набора проверяется как строка товара', async () => {
        const { sides, paths } = await check(type, {
            complectsComparison: [
                sideBody('ГАРАНТ-Офис', { total: { number: 1 } }),
                sideBody('ГАРАНТ-Юрист'),
            ],
        });

        expect(sides?.[0].total).toBeInstanceOf(ProductRowDto);
        expect(paths.length).toBeGreaterThan(0);
        for (const path of paths) {
            expect(path).toMatch(/^complectsComparison\.0\.total\./);
        }
    });
});
