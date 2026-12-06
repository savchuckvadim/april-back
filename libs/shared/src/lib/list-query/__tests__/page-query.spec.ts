import { pageResult } from '../page-result';
import { PAGE_DEFAULTS, resolvePage } from '../page-query';

describe('resolvePage', () => {
    it('без запроса: первая страница, размер по умолчанию', () => {
        expect(resolvePage({})).toEqual({
            page: 1,
            pageSize: PAGE_DEFAULTS.pageSize,
            skip: 0,
            take: PAGE_DEFAULTS.pageSize,
        });
    });

    it('вторая страница по десять: пропустить десять', () => {
        expect(resolvePage({ page: 2, pageSize: 10 })).toMatchObject({
            skip: 10,
            take: 10,
        });
    });

    it('мусор вместо числа берёт умолчание', () => {
        expect(resolvePage({ page: 0, pageSize: -5 })).toMatchObject({
            page: 1,
            pageSize: PAGE_DEFAULTS.pageSize,
        });
        expect(resolvePage({ page: 1.5 })).toMatchObject({ page: 1 });
    });

    it('размер обрезается потолком модуля', () => {
        expect(resolvePage({ pageSize: 900 })).toMatchObject({
            pageSize: PAGE_DEFAULTS.maxPageSize,
        });
        expect(
            resolvePage({ pageSize: 900 }, { maxPageSize: 200 }),
        ).toMatchObject({ pageSize: 200 });
    });

    it('своё умолчание размера модуля', () => {
        expect(resolvePage({}, { pageSize: 100 })).toMatchObject({
            pageSize: 100,
        });
    });
});

describe('pageResult', () => {
    const window = resolvePage({ page: 2, pageSize: 10 });

    it('страница ответа: счётчики и число страниц', () => {
        expect(pageResult({ items: ['a', 'b'], total: 21 }, window)).toEqual({
            items: ['a', 'b'],
            total: 21,
            page: 2,
            pageSize: 10,
            pages: 3,
        });
    });

    it('строки приводятся функцией', () => {
        expect(
            pageResult({ items: [1, 2], total: 2 }, window, n => `№${n}`).items,
        ).toEqual(['№1', '№2']);
    });

    it('пустой список: страниц нет', () => {
        expect(pageResult({ items: [], total: 0 }, window).pages).toBe(0);
    });
});
