import { toBatchFields } from '../batch-fields';

describe('поля карточки в команде пачки', () => {
    it('тексты экранируются, в списках — каждый элемент', () => {
        const fields = toBatchFields({
            title: 'Скидка 10% & подарок',
            links: ['CO_10', 'a+b'],
        });
        expect(fields.title).not.toContain('&');
        expect(decodeURIComponent(String(fields.title))).toBe(
            'Скидка 10% & подарок',
        );
        expect((fields.links as string[]).map(decodeURIComponent)).toEqual([
            'CO_10',
            'a+b',
        ]);
    });

    it('числа, ноль и пустая строка остаются как есть', () => {
        expect(toBatchFields({ count: 0, id: 15, name: '' })).toEqual({
            count: 0,
            id: 15,
            name: '',
        });
    });
});
