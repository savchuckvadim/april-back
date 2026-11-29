import { ProductRowDto } from '../../dto/product-row/product-row.dto';
import { DocumentProductRowService } from '../product-row.service';

/** Строка: 8187 в месяц, 4 месяца, сумма 32748 (с налогом 5/105 = 1559.43). */
const row = (): ProductRowDto =>
    ({
        name: 'Гарант-Офис',
        price: {
            default: 8187,
            current: 8187,
            quantity: 4,
            sum: 32748,
            month: 8187,
            measure: { name: 'мес.' },
            discount: { precent: 1 },
        },
        product: { name: 'Гарант-Офис', contract: { contract: null } },
        supply: { name: 'Интернет 1 ОД', forkp: '' },
    }) as unknown as ProductRowDto;

describe('DocumentProductRowService.getProducts: налог строки зависит от withTax', () => {
    const service = new DocumentProductRowService();
    const products = (withTax?: boolean) =>
        service.getProducts([row()], 'Договор', true, 1, null, withTax);

    it('withTax: налог строки — сумма × 5 / 105', () => {
        const [product] = products(true);

        expect(product.taxSum).toBe('1559.43');
        expect(product.taxSumString).toBe(
            'Одна тысяча пятьсот пятьдесят девять рублей 43 копейки',
        );
    });

    it('без НДС (поставщик без НДС или лицензия): налог пуст, как в итогах', () => {
        const [product] = products(false);

        expect(product.taxSum).toBe('');
        expect(product.taxSumString).toBe('');
        // остальные суммы строки не затронуты
        expect(product.productSum).toBe('32748.00');
        expect(product.productPrice).toBe('8187.00');
    });

    it('признак не передан: прежнее поведение, налог по ставке', () => {
        expect(products()[0].taxSum).toBe('1559.43');
    });
});
