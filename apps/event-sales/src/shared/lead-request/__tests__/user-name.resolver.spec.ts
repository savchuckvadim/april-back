import { Logger } from '@nestjs/common';
import { UserNameResolver } from '../user-name.resolver';

/**
 * Имена сотрудников: peekCached — только кэш (без портала, кэш не меняет);
 * resolve — кэш, на промахе один пакетный user.get и запись в тот же кэш.
 */

const DOMAIN = 'test.bitrix24.ru';
const CACHE_REF = { app: 'lead-request', domain: DOMAIN, key: 'user-names' };

function makeResolver(cached: Record<number, string> | null | Error) {
    const appCache = {
        get:
            cached instanceof Error
                ? jest.fn().mockRejectedValue(cached)
                : jest.fn().mockResolvedValue(cached),
        set: jest.fn().mockResolvedValue(undefined),
    };
    const bitrix = {
        batch: { user: { get: jest.fn() } },
        api: {
            callBatchWithConcurrency: jest.fn().mockResolvedValue([
                {
                    result: {
                        un_17: [{ NAME: 'Яна', LAST_NAME: 'Петрова' }],
                    },
                },
            ]),
        },
    };

    return {
        resolver: new UserNameResolver(appCache as never),
        appCache,
        bitrix,
    };
}

describe('UserNameResolver', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'debug').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    describe('peekCached — только кэш', () => {
        it('имя в кэше — оно; кэш не меняется', async () => {
            const { resolver, appCache } = makeResolver({ 17: 'Яна Петрова' });

            await expect(resolver.peekCached(DOMAIN, 17)).resolves.toBe(
                'Яна Петрова',
            );
            expect(appCache.get).toHaveBeenCalledWith(CACHE_REF);
            expect(appCache.set).not.toHaveBeenCalled();
        });

        it.each<[string, Record<number, string> | null | Error]>([
            ['кэша нет', null],
            ['в кэше другого сотрудника', { 5: 'Другой Сотрудник' }],
            ['кэш недоступен', new Error('Redis недоступен')],
        ])('%s — null, без записи', async (_title, cached) => {
            const { resolver, appCache } = makeResolver(cached);

            await expect(resolver.peekCached(DOMAIN, 17)).resolves.toBeNull();
            expect(appCache.set).not.toHaveBeenCalled();
        });
    });

    describe('resolve — как прежде', () => {
        it('все в кэше — без запроса к порталу', async () => {
            const { resolver, bitrix } = makeResolver({ 17: 'Яна Петрова' });

            await expect(
                resolver.resolve(DOMAIN, bitrix as never, [17]),
            ).resolves.toEqual({ 17: 'Яна Петрова' });
            expect(bitrix.api.callBatchWithConcurrency).not.toHaveBeenCalled();
        });

        it('промах — один пакетный user.get, итог в кэш вместе с прежним', async () => {
            const { resolver, appCache, bitrix } = makeResolver({
                5: 'Другой Сотрудник',
            });

            await expect(
                resolver.resolve(DOMAIN, bitrix as never, [17, 5]),
            ).resolves.toEqual({ 5: 'Другой Сотрудник', 17: 'Яна Петрова' });
            expect(bitrix.batch.user.get).toHaveBeenCalledTimes(1);
            expect(bitrix.batch.user.get).toHaveBeenCalledWith('un_17', {
                ID: 17,
            });
            expect(appCache.set).toHaveBeenCalledWith(
                expect.objectContaining({
                    ...CACHE_REF,
                    data: { 5: 'Другой Сотрудник', 17: 'Яна Петрова' },
                }),
            );
        });

        it('кэш недоступен — как промах: имя из портала', async () => {
            const { resolver, bitrix } = makeResolver(new Error('Redis'));

            await expect(
                resolver.resolve(DOMAIN, bitrix as never, [17]),
            ).resolves.toEqual({ 17: 'Яна Петрова' });
        });
    });
});
