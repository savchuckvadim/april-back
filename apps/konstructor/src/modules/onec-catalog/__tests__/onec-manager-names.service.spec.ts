import { OnecManagerNamesService } from '../services/onec-manager-names.service';

const build = (opts: {
    cached?: Record<number, string> | null;
    rows?: unknown[];
    fail?: boolean;
}) => {
    const appCache = {
        get: jest.fn().mockResolvedValue(opts.cached ?? null),
        setVolatile: jest.fn().mockResolvedValue(undefined),
    };
    const userGet = jest
        .fn()
        .mockImplementation(() =>
            opts.fail
                ? Promise.reject(new Error('портал недоступен'))
                : Promise.resolve({ result: opts.rows ?? [] }),
        );
    const pbx = {
        init: jest
            .fn()
            .mockResolvedValue({ bitrix: { user: { get: userGet } } }),
    };
    const service = new OnecManagerNamesService(
        appCache as never,
        pbx as never,
    );
    return { service, appCache, pbx, userGet };
};

describe('OnecManagerNamesService', () => {
    it('одним запросом читает имена сотрудников и кладёт в кэш на сутки', async () => {
        const { service, appCache, userGet } = build({
            rows: [
                { ID: '5', NAME: 'Иван', LAST_NAME: 'Петров' },
                { ID: '7', NAME: 'Анна', LAST_NAME: '' },
            ],
        });
        const names = await service.resolve('a.bitrix24.ru', [5, 7, 5, 0]);
        expect(names).toEqual({ 5: 'Иван Петров', 7: 'Анна' });
        expect(userGet).toHaveBeenCalledTimes(1);
        expect((userGet.mock.calls as unknown[][])[0][0]).toEqual({
            ID: [5, 7],
        });
        expect(appCache.setVolatile).toHaveBeenCalledWith(
            expect.objectContaining({
                domain: 'a.bitrix24.ru',
                ttlSeconds: 86400,
                data: { 5: 'Иван Петров', 7: 'Анна' },
            }),
        );
    });

    it('кэш: известные не читаются, портал спрашивается только о недостающих', async () => {
        const full = build({ cached: { 5: 'Иван Петров' } });
        expect(await full.service.resolve('d', [5])).toEqual({
            5: 'Иван Петров',
        });
        expect(full.pbx.init).not.toHaveBeenCalled();

        const part = build({
            cached: { 5: 'Иван Петров' },
            rows: [{ ID: 7, NAME: 'Анна' }],
        });
        expect(await part.service.resolve('d', [5, 7])).toEqual({
            5: 'Иван Петров',
            7: 'Анна',
        });
        expect((part.userGet.mock.calls as unknown[][])[0][0]).toEqual({
            ID: [7],
        });
    });

    it('сбой Битрикса: отдаёт то, что в кэше, и не падает', async () => {
        const { service, appCache } = build({
            cached: { 5: 'Иван Петров' },
            fail: true,
        });
        await expect(service.resolve('d', [5, 7])).resolves.toEqual({
            5: 'Иван Петров',
        });
        expect(appCache.setVolatile).not.toHaveBeenCalled();
    });

    it('сбой кэша не мешает: имена читаются из портала', async () => {
        const { service, appCache } = build({
            rows: [{ ID: 5, NAME: 'Иван' }],
        });
        appCache.get.mockRejectedValue(new Error('redis'));
        appCache.setVolatile.mockRejectedValue(new Error('redis'));
        await expect(service.resolve('d', [5])).resolves.toEqual({ 5: 'Иван' });
    });
});
