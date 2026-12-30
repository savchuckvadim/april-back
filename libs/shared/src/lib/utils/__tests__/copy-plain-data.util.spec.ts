import { copyPlainData } from '../copy-plain-data.util';

describe('copyPlainData', () => {
    const source = () => ({
        id: 1,
        title: 'Сделка',
        missing: undefined,
        nothing: null,
        fields: [{ code: 'op_inn', items: [{ code: 'yes' }] }],
    });

    it('копия равна источнику, вложенные объекты и массивы — новые', () => {
        const original = source();

        const result = copyPlainData(original);

        expect(result).toStrictEqual(original);
        expect(result.fields).not.toBe(original.fields);
        expect(result.fields[0].items[0]).not.toBe(original.fields[0].items[0]);
    });

    it('правка копии не задевает источник', () => {
        const original = source();

        const result = copyPlainData(original);
        result.fields[0].items.push({ code: 'no' });
        result.fields[0].code = 'испорчено';

        expect(original).toStrictEqual(source());
    });

    it('даты и экземпляры классов не разбираются на поля', () => {
        class Money {
            constructor(readonly value: number) {}
        }
        const original = { at: new Date(0), price: new Money(5) };

        const result = copyPlainData(original);

        expect(result.at).toBe(original.at);
        expect(result.price).toBeInstanceOf(Money);
    });

    it('объекты из другого контекста выполнения копируются как обычные', () => {
        const original = structuredClone(source());

        const result = copyPlainData(original);

        expect(result.fields).not.toBe(original.fields);
        expect(result).toEqual(source());
    });

    it('простые значения и пустота проходят насквозь', () => {
        expect(copyPlainData(5)).toBe(5);
        expect(copyPlainData(null)).toBeNull();
        expect(copyPlainData(undefined)).toBeUndefined();
    });
});
