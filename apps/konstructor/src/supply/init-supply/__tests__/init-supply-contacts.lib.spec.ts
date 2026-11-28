import {
    mergeSupplyContactIds,
    missingContactIds,
    nextContactSort,
    orderedBindingIds,
    toPositiveId,
    uniqueContactIds,
} from '../lib/init-supply-contacts';

describe('init-supply-contacts: идентификаторы', () => {
    it('toPositiveId принимает положительные целые числом и строкой', () => {
        expect(toPositiveId(7)).toBe(7);
        expect(toPositiveId('42')).toBe(42);
    });

    it.each([0, -3, 1.5, 'abc', '', null, undefined, {}, NaN])(
        'toPositiveId отбрасывает %p',
        value => {
            expect(toPositiveId(value)).toBeNull();
        },
    );

    it('uniqueContactIds убирает дубли и мусор, порядок первого появления', () => {
        expect(uniqueContactIds(['5', 3, 5, 'x', null, '3', 9, 0])).toEqual([
            5, 3, 9,
        ]);
    });
});

describe('init-supply-contacts: порядок привязок', () => {
    it('основной контакт первым, остальные по SORT', () => {
        const ids = orderedBindingIds([
            { CONTACT_ID: 1, SORT: 100, IS_PRIMARY: 'N' },
            { CONTACT_ID: 3, SORT: 300, IS_PRIMARY: 'Y' },
            { CONTACT_ID: 2, SORT: 50, IS_PRIMARY: 'N' },
        ]);

        expect(ids).toEqual([3, 2, 1]);
    });

    it('привязки без SORT идут после привязок с SORT, равные сохраняют порядок ответа', () => {
        const ids = orderedBindingIds([
            { CONTACT_ID: 4 },
            { CONTACT_ID: 5, SORT: null },
            { CONTACT_ID: 6, SORT: '200' },
            { CONTACT_ID: 7, SORT: 200 },
        ]);

        expect(ids).toEqual([6, 7, 4, 5]);
    });

    it('пустой и отсутствующий набор дают пустой список', () => {
        expect(orderedBindingIds([])).toEqual([]);
        expect(orderedBindingIds(null)).toEqual([]);
        expect(orderedBindingIds(undefined)).toEqual([]);
    });

    it('контакт, повторённый в привязках, берётся один раз', () => {
        expect(
            orderedBindingIds([
                { CONTACT_ID: 8, IS_PRIMARY: 'Y' },
                { CONTACT_ID: '8', IS_PRIMARY: 'N' },
            ]),
        ).toEqual([8]);
    });
});

describe('init-supply-contacts: объединение', () => {
    it('форма, сделка, компания: без дублей, форма первой', () => {
        expect(
            mergeSupplyContactIds({
                form: ['20', '21'],
                deal: [21, 22],
                company: [22, 23, 20],
            }),
        ).toEqual([20, 21, 22, 23]);
    });

    it('форма пуста: основной контакт сделки открывает список', () => {
        expect(
            mergeSupplyContactIds({ form: [], deal: [5, 6], company: [7] }),
        ).toEqual([5, 6, 7]);
    });

    it('missingContactIds возвращает только тех, кого нет в сделке', () => {
        expect(missingContactIds([1, 2, 3, 4], [2, 4])).toEqual([1, 3]);
        expect(missingContactIds([1, 2], [1, 2])).toEqual([]);
        expect(missingContactIds([1, 2], [])).toEqual([1, 2]);
    });
});

describe('init-supply-contacts: SORT добавляемых контактов', () => {
    it('после самого большого SORT среди привязанных, шагом по позиции', () => {
        const bound = [{ SORT: 100 }, { SORT: '300' }, { SORT: 200 }];

        expect(nextContactSort(bound, 0)).toBe(310);
        expect(nextContactSort(bound, 1)).toBe(320);
    });

    it('привязанных нет или SORT не прочитан: SORT назначит Битрикс', () => {
        expect(nextContactSort([], 0)).toBeNull();
        expect(nextContactSort([{ SORT: null }, {}], 0)).toBeNull();
    });
});
