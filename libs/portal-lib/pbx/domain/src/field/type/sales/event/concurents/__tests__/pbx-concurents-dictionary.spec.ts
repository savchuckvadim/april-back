import { findPbxSalesEventField } from '../../pbx-sales-event-field.type';
import { PBX_CONCURENTS_DICTIONARY } from '../pbx-concurents-dictionary.const';

describe('PBX_CONCURENTS_DICTIONARY', () => {
    const items: readonly { code: string }[] =
        findPbxSalesEventField('concurents_multiple')?.items ?? [];
    const itemCodes = items.map(item => item.code);

    it('в поле «Конкуренты» есть «Гарант (другой партнёр)»', () => {
        expect(itemCodes).toContain('garant_other');
    });

    it('каждый бренд словаря — item-код поля, без повторов', () => {
        const brands = PBX_CONCURENTS_DICTIONARY.map(
            entry => entry.brand as string,
        );
        expect(brands.every(brand => itemCodes.includes(brand))).toBe(true);
        expect(new Set(brands).size).toBe(brands.length);
    });

    it('«Другое» в словаре не описывается — это итог для нераспознанного', () => {
        expect(
            PBX_CONCURENTS_DICTIONARY.some(entry => entry.brand === 'other'),
        ).toBe(false);
    });
});
