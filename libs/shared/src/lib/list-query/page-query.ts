import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

/** Размеры страницы по умолчанию: свои пределы модуль задаёт в `resolvePage`. */
export const PAGE_DEFAULTS = {
    page: 1,
    pageSize: 50,
    maxPageSize: 500,
} as const;

/**
 * Запрос страницы списка: номер с 1 и размер. Модуль наследует его и добавляет
 * свои фильтры, остальное (значения по умолчанию, `skip`/`take`) считает
 * {@link resolvePage}.
 */
export class PageQueryDto {
    @ApiPropertyOptional({
        description: 'Номер страницы, начиная с 1.',
        type: Number,
        minimum: 1,
        default: PAGE_DEFAULTS.page,
    })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    page?: number;

    @ApiPropertyOptional({
        description: `Записей на странице (1–${PAGE_DEFAULTS.maxPageSize}).`,
        type: Number,
        minimum: 1,
        maximum: PAGE_DEFAULTS.maxPageSize,
        default: PAGE_DEFAULTS.pageSize,
    })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(PAGE_DEFAULTS.maxPageSize)
    pageSize?: number;
}

/** Окно страницы, готовое для Prisma (`skip`, `take`) и для ответа. */
export interface PageWindow {
    /** Номер страницы с 1. */
    readonly page: number;
    readonly pageSize: number;
    readonly skip: number;
    readonly take: number;
}

/** Свои значения по умолчанию и потолок размера страницы. */
export interface PageDefaults {
    readonly pageSize?: number;
    readonly maxPageSize?: number;
}

const wholeOr = (value: number | undefined, fallback: number): number =>
    Number.isInteger(value) && (value as number) >= 1
        ? (value as number)
        : fallback;

/**
 * Запрос страницы → окно. Нет или мусор — страница 1 и размер по умолчанию;
 * размер выше потолка обрезается.
 */
export const resolvePage = (
    query: { page?: number; pageSize?: number },
    defaults: PageDefaults = {},
): PageWindow => {
    const maxPageSize = defaults.maxPageSize ?? PAGE_DEFAULTS.maxPageSize;
    const page = wholeOr(query.page, PAGE_DEFAULTS.page);
    const pageSize = Math.min(
        wholeOr(query.pageSize, defaults.pageSize ?? PAGE_DEFAULTS.pageSize),
        maxPageSize,
    );
    return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize };
};
