import { ClientAccount } from '../deletion.types';
import { splitClientAccounts } from '../lib/client-accounts.util';

const account = (
    id: number,
    overrides: Partial<ClientAccount> = {},
): ClientAccount => ({
    id: BigInt(id),
    name: 'Пётр',
    surname: 'Иванов',
    email: `u${id}@company.ru`,
    inUse: false,
    ...overrides,
});

describe('splitClientAccounts', () => {
    it('учёток нет — и строк нет', () => {
        expect(splitClientAccounts([])).toEqual({
            blockers: [],
            removable: [],
        });
    });

    it('с доступом — мешает и подсказывает, что сделать', () => {
        const { blockers, removable } = splitClientAccounts([
            account(1, { inUse: true }),
        ]);

        expect(removable).toEqual([]);
        expect(blockers).toEqual([
            {
                title: 'Учётки людей',
                count: 1,
                more: false,
                hint: 'Иванов Пётр, u1@company.ru. Сначала снимите доступ и отвяжите Telegram в разделе «Сотрудники» портала.',
            },
        ]);
    });

    it('ни имени, ни почты — номер учётки', () => {
        const { removable } = splitClientAccounts([
            account(9, { name: '', surname: '', email: null }),
        ]);

        expect(removable[0].hint).toBe('учётка № 9');
    });

    it('людей много — пятеро поимённо, остальные числом', () => {
        const { removable } = splitClientAccounts(
            Array.from({ length: 7 }, (_, index) => account(index + 1)),
        );

        expect(removable[0].count).toBe(7);
        expect(removable[0].hint).toContain('u5@company.ru и ещё 2');
        expect(removable[0].hint).not.toContain('u6@company.ru');
    });
});
