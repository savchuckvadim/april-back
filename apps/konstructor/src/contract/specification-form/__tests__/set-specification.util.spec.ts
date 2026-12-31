import { ProductTypeEnum } from '@app/konstructor/document-generate/dto/product/product.dto';
import type { ProductRowDto } from '@app/konstructor/document-generate/dto/product-row/product-row.dto';
import { SupplyTypeEnum } from '@app/konstructor/document-generate/type/bx-rq.type';
import {
    garantRow,
    JURIST,
    OFFICE,
} from '../../generate/__tests__/fixtures/contract-request.fixture';
import {
    productNamesOf,
    rowsMoney,
    toSupplyType,
} from '../lib/set-specification.util';

describe('спецификация набора: из чего она собирается', () => {
    const office = garantRow(OFFICE);
    const packet = {
        ...garantRow(JURIST),
        name: 'Legal Tech. Малый пакет',
        productType: ProductTypeEnum.lt,
    } as ProductRowDto;

    it.each([
        ['proxima', SupplyTypeEnum.PROXIMA],
        ['internet', SupplyTypeEnum.INTERNET],
        ['что-то новое', SupplyTypeEnum.INTERNET],
        [undefined, SupplyTypeEnum.INTERNET],
    ])('поставка %s читается как %s', (value, expected) => {
        expect(toSupplyType(value)).toBe(expected);
    });

    it('набор называют строки Гаранта, пакеты услуг в название не входят', () => {
        expect(productNamesOf([office, packet])).toEqual([OFFICE.title]);
    });

    it('в деньги идут все строки с ценой, строка без цены пропускается', () => {
        const free = {
            ...office,
            price: undefined,
        } as unknown as ProductRowDto;

        expect(rowsMoney([office, packet, free])).toEqual(
            [office, packet].map(({ price }) => ({
                month: price.month,
                sum: price.sum,
                quantity: price.quantity,
            })),
        );
    });
});
