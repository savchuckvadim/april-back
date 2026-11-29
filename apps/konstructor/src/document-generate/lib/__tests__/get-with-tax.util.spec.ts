import { RqEntity } from '@lib/portal-lib/konstructor/provider';
import { CONTRACT_LTYPE } from '../../type/contract.type';
import { getWithTax } from '../get-with-tax.util';

const provider = (withTax: boolean): RqEntity =>
    ({ id: 1, withTax }) as unknown as RqEntity;

describe('getWithTax: НДС начисляется поставщику на НДС и не лицензии', () => {
    it('поставщик на НДС: услуги, абонемент и ключ — с НДС', () => {
        for (const type of [
            CONTRACT_LTYPE.SERVICE,
            CONTRACT_LTYPE.ABON,
            CONTRACT_LTYPE.KEY,
        ]) {
            expect(getWithTax(provider(true), type)).toBe(true);
        }
    });

    it('лицензия: без НДС независимо от поставщика', () => {
        expect(getWithTax(provider(true), CONTRACT_LTYPE.LIC)).toBe(false);
        expect(getWithTax(provider(false), CONTRACT_LTYPE.LIC)).toBe(false);
    });

    it('поставщик без НДС или поставщика нет: без НДС при любом виде договора', () => {
        for (const type of Object.values(CONTRACT_LTYPE)) {
            expect(getWithTax(provider(false), type)).toBe(false);
            expect(getWithTax(null, type)).toBe(false);
        }
    });
});
