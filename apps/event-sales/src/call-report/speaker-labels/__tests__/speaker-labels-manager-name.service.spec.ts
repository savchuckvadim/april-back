import { Logger } from '@nestjs/common';
import { UserNameResolver } from '../../../shared/lead-request/user-name.resolver';
import { SpeakerLabelsManagerNameService } from '../speaker-labels-manager-name.service';
import { DOMAIN } from './speaker-labels.fixture';

/**
 * Имя менеджера для подсказки разметке: сначала только общий кэш имён
 * сотрудников (настоящий UserNameResolver поверх подставного AppCache) — без
 * инстанса Битрикса; промах — инстанс портала и один пакетный user.get.
 * Логин-почта или цифры вместо имени — без подсказки и без warn; ошибка или
 * пустое имя — без подсказки, одна строка warn без личных данных.
 */

interface SourceOptions {
    /** Карта имён в кэше; null — промах. */
    cached?: Record<number, string> | null;
    /** Ответ user.get по сотруднику 17; null — пусто. */
    fetched?: { NAME?: string; LAST_NAME?: string; LOGIN?: string } | null;
    /** Отказ PBXService.init — любым значением, в том числе не Error. */
    initError?: unknown;
    batchError?: Error;
}

function makeSource(options: SourceOptions = {}) {
    const appCache = {
        get: jest.fn().mockResolvedValue(options.cached ?? null),
        set: jest.fn().mockResolvedValue(undefined),
    };
    const bitrix = {
        batch: { user: { get: jest.fn() } },
        api: {
            callBatchWithConcurrency: options.batchError
                ? jest.fn().mockRejectedValue(options.batchError)
                : jest.fn().mockResolvedValue([
                      {
                          result: {
                              un_17: options.fetched ? [options.fetched] : [],
                          },
                      },
                  ]),
        },
    };
    const pbx = {
        init:
            'initError' in options
                ? jest.fn().mockRejectedValue(options.initError)
                : jest.fn().mockResolvedValue({ bitrix }),
    };
    const source = new SpeakerLabelsManagerNameService(
        pbx as never,
        new UserNameResolver(appCache as never),
    );

    return { source, appCache, bitrix, pbx };
}

describe('SpeakerLabelsManagerNameService.managerNameOf', () => {
    let warn: jest.SpyInstance;
    /** Текст строки журнала warn номер `call`. */
    const warnText = (call: number): string =>
        String((warn.mock.calls[call] as unknown[])[0]);

    beforeEach(() => {
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
        jest.spyOn(Logger.prototype, 'debug').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('имя есть в кэше — из кэша: инстанс Битрикса не берётся, запросов нет', async () => {
        const { source, bitrix, pbx, appCache } = makeSource({
            cached: { 17: 'Яна Петрова' },
        });

        await expect(source.managerNameOf(DOMAIN, '17')).resolves.toBe(
            'Яна Петрова',
        );
        expect(pbx.init).not.toHaveBeenCalled();
        expect(appCache.get).toHaveBeenCalledTimes(1);
        expect(bitrix.batch.user.get).not.toHaveBeenCalled();
        expect(bitrix.api.callBatchWithConcurrency).not.toHaveBeenCalled();
        expect(appCache.set).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalled();
    });

    it('промах кэша — инстанс портала и один пакетный user.get, имя кладётся в тот же кэш', async () => {
        const { source, bitrix, appCache, pbx } = makeSource({
            cached: { 5: 'Другой Сотрудник' },
            fetched: { NAME: 'Яна', LAST_NAME: 'Петрова' },
        });

        await expect(source.managerNameOf(DOMAIN, '17')).resolves.toBe(
            'Яна Петрова',
        );
        expect(pbx.init).toHaveBeenCalledTimes(1);
        expect(pbx.init).toHaveBeenCalledWith(DOMAIN);
        expect(bitrix.batch.user.get).toHaveBeenCalledTimes(1);
        expect(bitrix.batch.user.get).toHaveBeenCalledWith('un_17', { ID: 17 });
        expect(bitrix.api.callBatchWithConcurrency).toHaveBeenCalledTimes(1);
        expect(appCache.set).toHaveBeenCalledWith(
            expect.objectContaining({
                domain: DOMAIN,
                data: { 5: 'Другой Сотрудник', 17: 'Яна Петрова' },
            }),
        );
        expect(warn).not.toHaveBeenCalled();
    });

    it('сотрудник не задан или не число — ни кэша, ни Битрикса', async () => {
        const { source, pbx, appCache } = makeSource();

        await expect(source.managerNameOf(DOMAIN, null)).resolves.toBeNull();
        await expect(source.managerNameOf(DOMAIN, 'abc')).resolves.toBeNull();
        await expect(source.managerNameOf(DOMAIN, '0')).resolves.toBeNull();
        expect(pbx.init).not.toHaveBeenCalled();
        expect(appCache.get).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalled();
    });

    describe('вместо имени логин-почта или цифры — без подсказки и без warn', () => {
        it.each(['yana.petrova@april.ru', 'manager17', 'Яна 2'])(
            'в кэше «%s»',
            async cachedName => {
                const { source, pbx } = makeSource({
                    cached: { 17: cachedName },
                });

                await expect(
                    source.managerNameOf(DOMAIN, '17'),
                ).resolves.toBeNull();
                expect(pbx.init).not.toHaveBeenCalled();
                expect(warn).not.toHaveBeenCalled();
            },
        );

        it('из Битрикса пришёл только LOGIN (почта)', async () => {
            const { source, pbx } = makeSource({
                fetched: { NAME: '', LAST_NAME: '', LOGIN: 'yana@april.ru' },
            });

            await expect(
                source.managerNameOf(DOMAIN, '17'),
            ).resolves.toBeNull();
            expect(pbx.init).toHaveBeenCalledTimes(1);
            expect(warn).not.toHaveBeenCalled();
        });
    });

    it('портал недоступен — без подсказки, одна строка warn без имени и id', async () => {
        const { source } = makeSource({
            initError: new Error('портал не найден'),
        });

        await expect(source.managerNameOf(DOMAIN, '17')).resolves.toBeNull();
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warnText(0)).toContain('портал не найден');
        expect(warnText(0)).not.toContain('17');
    });

    it.each([
        ['null', null],
        ['undefined', undefined],
        ['строка', 'тайм-аут'],
    ])(
        'отказ не ошибкой (%s) — без подсказки, одна строка warn, не падает',
        async (_title, initError) => {
            const { source } = makeSource({ initError });

            await expect(
                source.managerNameOf(DOMAIN, '17'),
            ).resolves.toBeNull();
            expect(warn).toHaveBeenCalledTimes(1);
            expect(warnText(0)).toContain(
                `разметка без подсказки: ${String(initError)}`,
            );
        },
    );

    it('Битрикс не ответил или имени нет — без подсказки, одна строка warn', async () => {
        const failed = makeSource({ batchError: new Error('сбой сети') });
        await expect(
            failed.source.managerNameOf(DOMAIN, '17'),
        ).resolves.toBeNull();
        expect(warn).toHaveBeenCalledTimes(1);

        const empty = makeSource({ fetched: { NAME: ' ', LAST_NAME: '' } });
        await expect(
            empty.source.managerNameOf(DOMAIN, '17'),
        ).resolves.toBeNull();
        expect(warn).toHaveBeenCalledTimes(2);
        expect(warnText(1)).toContain('разметка без подсказки');
    });
});
