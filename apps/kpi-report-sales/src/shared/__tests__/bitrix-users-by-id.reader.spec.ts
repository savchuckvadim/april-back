import { BitrixUsersByIdReader } from '../lib/bitrix-users-by-id.reader';

interface UserRow {
    ID: string;
    NAME?: string;
    LAST_NAME?: string;
}

function bitrixWith(rowOf: (id: string) => UserRow) {
    const get = jest.fn((filter: { '=ID': string[] }) =>
        Promise.resolve({ result: filter['=ID'].map(rowOf) }),
    );
    return { bitrix: { user: { get } }, get };
}

const named = (id: string): UserRow => ({
    ID: id,
    NAME: `Имя${id}`,
    LAST_NAME: `Фамилия${id}`,
});

describe('BitrixUsersByIdReader: общее ядро user.get по списку id', () => {
    it('id строками в =ID, поля ID/NAME/LAST_NAME; пустые поля — пустые строки', async () => {
        const { bitrix, get } = bitrixWith(id =>
            id === '2' ? { ID: id } : named(id),
        );
        const warn = jest.fn();
        const users = await new BitrixUsersByIdReader(
            bitrix as never,
            { warn },
            'Имена',
        ).read([1, 2]);
        expect(get).toHaveBeenCalledWith({ '=ID': ['1', '2'] }, [
            'ID',
            'NAME',
            'LAST_NAME',
        ]);
        expect(users).toEqual([
            { id: 1, name: 'Имя1', lastName: 'Фамилия1' },
            { id: 2, name: '', lastName: '' },
        ]);
        expect(warn).not.toHaveBeenCalled();
    });

    it('по вызову на каждые 50 id, по очереди; сбой пачки — warn с подписью и id, прочие читаются', async () => {
        const { bitrix, get } = bitrixWith(named);
        get.mockRejectedValueOnce(new Error('QUERY_LIMIT_EXCEEDED'));
        const warn = jest.fn<void, [string]>();
        const ids = Array.from({ length: 120 }, (_, index) => index + 1);
        const users = await new BitrixUsersByIdReader(
            bitrix as never,
            { warn },
            '[metka] имена',
        ).read(ids);
        expect(get.mock.calls.map(([filter]) => filter['=ID'].length)).toEqual([
            50, 50, 20,
        ]);
        expect(users).toHaveLength(70);
        expect(users[0].id).toBe(51);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][0]).toMatch(
            /^\[metka\] имена 1, 2, .* не прочитаны: QUERY_LIMIT_EXCEEDED$/,
        );
    });

    it('пустой список — без вызовов', async () => {
        const { bitrix, get } = bitrixWith(named);
        const users = await new BitrixUsersByIdReader(
            bitrix as never,
            { warn: jest.fn() },
            'Имена',
        ).read([]);
        expect(users).toEqual([]);
        expect(get).not.toHaveBeenCalled();
    });
});
