import {
    countRowsQuery,
    MAX_COUNTED_ROWS,
    toLinkedTables,
} from '../lib/linked-rows.sql';

describe('toLinkedTables', () => {
    it('колонка из внешнего ключа и по названию — одна', () => {
        expect(
            toLinkedTables([
                { tableName: 'portal_users', columnName: 'portal_id' },
                { tableName: 'portal_users', columnName: 'portal_id' },
            ]),
        ).toEqual([
            {
                table: 'portal_users',
                idColumns: ['portal_id'],
                domainColumns: [],
            },
        ]);
    });

    it('различает колонки с id и с доменом', () => {
        expect(
            toLinkedTables([
                { tableName: 'agents', columnName: 'portalId' },
                { tableName: 'deals', columnName: 'domain' },
                { tableName: 'deals', columnName: 'portalId' },
                { tableName: 'ai_methodologies', columnName: 'portal_domain' },
                {
                    tableName: 'portal_invites',
                    columnName: 'redeemed_portal_id',
                },
            ]),
        ).toEqual([
            { table: 'agents', idColumns: ['portalId'], domainColumns: [] },
            {
                table: 'deals',
                idColumns: ['portalId'],
                domainColumns: ['domain'],
            },
            {
                table: 'ai_methodologies',
                idColumns: [],
                domainColumns: ['portal_domain'],
            },
            {
                table: 'portal_invites',
                idColumns: ['redeemed_portal_id'],
                domainColumns: [],
            },
        ]);
    });
});

describe('countRowsQuery', () => {
    const agents = {
        table: 'agents',
        idColumns: ['portalId'],
        domainColumns: [],
    };
    const deals = {
        table: 'deals',
        idColumns: ['portalId'],
        domainColumns: ['domain'],
    };

    it('собирает один запрос, значения — параметрами по порядку', () => {
        const query = countRowsQuery([agents, deals], 7, [
            'a.ru',
            'https://a.ru',
        ]);

        expect(query?.sql).toBe(
            "SELECT 'agents' AS tableName, COUNT(*) AS counted " +
                'FROM (SELECT 1 FROM `agents` WHERE `portalId` = ? ' +
                `LIMIT ${MAX_COUNTED_ROWS + 1}) AS found` +
                ' UNION ALL ' +
                "SELECT 'deals' AS tableName, COUNT(*) AS counted " +
                'FROM (SELECT 1 FROM `deals` WHERE `portalId` = ? OR `domain` IN (?, ?) ' +
                `LIMIT ${MAX_COUNTED_ROWS + 1}) AS found`,
        );
        expect(query?.params).toEqual(['7', '7', 'a.ru', 'https://a.ru']);
    });

    it('домен сравнивается только целиком: ни LIKE, ни «%»', () => {
        const query = countRowsQuery([deals], 7, ['garant.bitrix24.ru']);

        expect(query?.sql).not.toMatch(/like|regexp|%/i);
        expect(query?.params).not.toContain('april-garant.bitrix24.ru');
    });

    it('домена нет — таблица только с доменом пропускается', () => {
        const onlyDomain = {
            table: 'ai_methodologies',
            idColumns: [],
            domainColumns: ['portal_domain'],
        };
        expect(countRowsQuery([onlyDomain], 7, [])).toBeNull();
        expect(countRowsQuery([onlyDomain, agents], 7, [])?.params).toEqual([
            '7',
        ]);
    });

    it('таблиц нет — считать нечего', () => {
        expect(countRowsQuery([], 7, ['a.ru'])).toBeNull();
    });

    it('странное имя в запрос не попадает', () => {
        expect(() =>
            countRowsQuery([{ ...agents, table: 'agents` x' }], 7, []),
        ).toThrow('Недопустимое имя');
        expect(() =>
            countRowsQuery([{ ...agents, idColumns: ["id' or 1"] }], 7, []),
        ).toThrow('Недопустимое имя');
    });
});
