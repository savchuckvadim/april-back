import { ApiProperty } from '@nestjs/swagger';
import { PageWindow } from './page-query';

/** Строки одной страницы и сколько их всего по фильтру (то, что отдаёт репозиторий). */
export interface PageSlice<T> {
    readonly items: T[];
    readonly total: number;
}

/** Страница списка в ответе API. */
export interface PageResult<T> extends PageSlice<T> {
    readonly page: number;
    readonly pageSize: number;
    /** Сколько всего страниц; у пустого списка 0. */
    readonly pages: number;
}

/**
 * Основа ответа-страницы для Swagger. Класс-наследник объявляет `items` со
 * своим типом: `@ApiProperty({ type: [Row] }) items!: Row[];`.
 */
export abstract class PageResultDto {
    @ApiProperty({ description: 'Всего записей по фильтру.' })
    total!: number;

    @ApiProperty({ description: 'Текущая страница, с 1.' })
    page!: number;

    @ApiProperty({ description: 'Записей на странице.' })
    pageSize!: number;

    @ApiProperty({ description: 'Всего страниц.' })
    pages!: number;
}

/** Срез репозитория и окно запроса → страница ответа. */
export const pageResult = <T, U = T>(
    slice: PageSlice<T>,
    window: PageWindow,
    map: (item: T) => U = item => item as unknown as U,
): PageResult<U> => ({
    items: slice.items.map(map),
    total: slice.total,
    page: window.page,
    pageSize: window.pageSize,
    pages: Math.ceil(slice.total / window.pageSize),
});
