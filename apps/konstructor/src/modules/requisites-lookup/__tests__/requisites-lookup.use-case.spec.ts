import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import {
    DadataAuthError,
    DadataBadResponseError,
    DadataKeyNotConfiguredError,
    DadataNetworkError,
    DadataRateLimitError,
    DadataRequestError,
    DadataValidationError,
    type BankRequisites,
    type OrganizationRequisites,
} from '@lib/dadata';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { RequisitesLookupUseCase } from '../use-cases/requisites-lookup.use-case';
import { cacheKeys, makeRedis } from './redis.fake';

const DOMAIN = 'april-garant.bitrix24.ru';
const USER = '447';
const SECRET = 'sk-dadata-secret-key';
const INN = '7707083893';
const INN_IP = '784806113663';
const OGRN = '1027700132195';
const OGRNIP = '304500116000157';

const org = (inn: string, kpp: string | null = '770701001') =>
    ({
        type: 'LEGAL',
        branchType: 'MAIN',
        inn,
        kpp,
        ogrn: OGRN,
        fullName: 'ОБЩЕСТВО "РОМАШКА"',
        shortName: 'ООО "РОМАШКА"',
        opf: 'ООО',
        address: 'г Москва',
        director: { name: 'Иванов И.И.', post: 'Директор' },
        person: null,
        registrationDate: '2015-06-11',
        okpo: null,
        oktmo: null,
        okved: '62.01',
        status: 'ACTIVE',
    }) as OrganizationRequisites;

const bankRow: BankRequisites = {
    bic: '044525225',
    name: 'ПАО СБЕРБАНК',
    shortName: 'Сбербанк',
    correspondentAccount: '30101810400000000225',
    address: null,
    swift: null,
    inn: null,
    kpp: null,
    registrationNumber: '1481',
    status: 'ACTIVE',
};

const bicOf = (n: number): string => String(100000000 + n);

/** Ошибка, которую use-case вернул вызывающему: UserInputException с кодом. */
const codeOf = (error: unknown): string | undefined =>
    error instanceof UserInputException ? error.details.code : undefined;

describe('RequisitesLookupUseCase', () => {
    const dadata = {
        findPartyByInn: jest.fn(),
        findPartyByOgrn: jest.fn(),
        findBankByBic: jest.fn(),
    };
    const appSettings = { resolve: jest.fn() };
    let logs: string[];
    let errorSpy: jest.SpyInstance;

    const build = (redis?: ReturnType<typeof makeRedis>) =>
        new RequisitesLookupUseCase(
            dadata as never,
            appSettings as never,
            redis?.service,
        );

    const lookup = (
        useCase: RequisitesLookupUseCase,
        extra: Record<string, string> = { inn: INN },
        user: string = USER,
    ) => useCase.lookup({ domain: DOMAIN, ...extra }, user);

    const failure = async (promise: Promise<unknown>): Promise<unknown> => {
        try {
            await promise;
        } catch (error) {
            return error;
        }
        throw new Error('ожидалась ошибка');
    };

    beforeEach(() => {
        Object.values(dadata).forEach(fn => fn.mockReset());
        appSettings.resolve.mockReset();
        appSettings.resolve.mockResolvedValue({
            requisitesLookupEnabled: true,
        });
        logs = [];
        const sink = (message: unknown) => {
            logs.push(String(message));
        };
        jest.spyOn(Logger.prototype, 'log').mockImplementation(sink);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(sink);
        errorSpy = jest
            .spyOn(Logger.prototype, 'error')
            .mockImplementation(sink);
    });

    afterEach(() => jest.restoreAllMocks());

    describe('настройка портала', () => {
        it('выключена: отказ с кодом REQUISITES_DISABLED, DaData не вызвана', async () => {
            appSettings.resolve.mockResolvedValue({
                requisitesLookupEnabled: false,
            });
            const a = await failure(lookup(build()));
            const b = await failure(
                build().bank({ domain: DOMAIN, bic: '044525225' }, USER),
            );
            expect(codeOf(a)).toBe('REQUISITES_DISABLED');
            expect(codeOf(b)).toBe('REQUISITES_DISABLED');
            expect(dadata.findPartyByInn).not.toHaveBeenCalled();
        });

        it('настройки не прочитались: как выключено', async () => {
            appSettings.resolve.mockRejectedValue(new Error('db'));
            const error = await failure(lookup(build()));
            expect(codeOf(error)).toBe('REQUISITES_DISABLED');
        });
    });

    describe('кэш', () => {
        it('промах: поход в DaData и запись на сутки; повтор из кэша; ключ без ИНН', async () => {
            const redis = makeRedis();
            const useCase = build(redis);
            dadata.findPartyByInn.mockResolvedValue([org(INN)]);

            const first = await lookup(useCase);
            const second = await lookup(useCase, { inn: INN }, '999');

            expect(first.items[0]).toMatchObject({
                inn: INN,
                directorName: 'Иванов И.И.',
                personName: null,
            });
            expect(second).toEqual(first);
            expect(dadata.findPartyByInn).toHaveBeenCalledTimes(1);
            const [key] = cacheKeys(redis.store);
            expect(key).toMatch(
                /^konstructor:requisites:v1:party:[0-9a-f]{16}$/,
            );
            expect(key).not.toContain(INN);
            expect(redis.ttl.get(key)).toBe(86400);
            expect(logs.some(l => l.includes('cache=hit'))).toBe(true);
        });

        it('ИНН вместе с ОГРН ищет по ИНН; ОГРН отдельно по ОГРН', async () => {
            const useCase = build(makeRedis());
            dadata.findPartyByInn.mockResolvedValue([org(INN)]);
            dadata.findPartyByOgrn.mockResolvedValue([org(INN)]);
            await lookup(useCase, { inn: INN, ogrn: OGRN });
            expect(dadata.findPartyByOgrn).not.toHaveBeenCalled();
            await lookup(useCase, { ogrn: OGRN });
            expect(dadata.findPartyByOgrn).toHaveBeenCalledWith(OGRN);
        });

        it('пробелы и регистр КПП нормализуются: один ключ и один поход', async () => {
            const redis = makeRedis();
            const useCase = build(redis);
            dadata.findPartyByInn.mockResolvedValue([org(INN, '77070A001')]);
            await lookup(useCase, { inn: INN, kpp: '77070a001' });
            await lookup(useCase, { inn: ` ${INN} `, kpp: ' 77070A001' });
            expect(dadata.findPartyByInn).toHaveBeenCalledTimes(1);
            expect(cacheKeys(redis.store)).toHaveLength(1);
        });

        it('«не найдено» хранится час, банк тоже', async () => {
            const redis = makeRedis();
            const useCase = build(redis);
            dadata.findPartyByInn.mockResolvedValue([]);
            dadata.findBankByBic.mockResolvedValue(null);
            await lookup(useCase);
            await lookup(useCase);
            await useCase.bank({ domain: DOMAIN, bic: '044525225' }, USER);
            await useCase.bank({ domain: DOMAIN, bic: '044525225' }, USER);
            expect(dadata.findPartyByInn).toHaveBeenCalledTimes(1);
            expect(dadata.findBankByBic).toHaveBeenCalledTimes(1);
            const ttls = cacheKeys(redis.store).map(k => redis.ttl.get(k));
            expect(ttls).toEqual([3600, 3600]);
        });

        it('найденный банк хранится сутки', async () => {
            const redis = makeRedis();
            dadata.findBankByBic.mockResolvedValue(bankRow);
            const result = await build(redis).bank(
                { domain: DOMAIN, bic: '044525225' },
                USER,
            );
            expect(result.bank?.correspondentAccount).toBe(
                '30101810400000000225',
            );
            expect(redis.ttl.get(cacheKeys(redis.store)[0])).toBe(86400);
        });

        it('запись неверной формы в кэше считается промахом', async () => {
            const redis = makeRedis();
            const useCase = build(redis);
            dadata.findPartyByInn.mockResolvedValue([org(INN)]);
            await lookup(useCase);
            const key = cacheKeys(redis.store)[0];
            redis.store.set(key, JSON.stringify([{ foo: 1 }]));
            const again = await lookup(useCase);
            expect(again.items[0]?.inn).toBe(INN);
            expect(dadata.findPartyByInn).toHaveBeenCalledTimes(2);
        });

        it('Redis недоступен: идём в DaData, лимиты пропускаем, ИНН ИП нет в логах', async () => {
            const redis = makeRedis(true);
            const useCase = build(redis);
            dadata.findPartyByInn.mockResolvedValue([org(INN_IP, null)]);
            const result = await lookup(useCase, { inn: INN_IP });
            expect(result.items).toHaveLength(1);
            expect(logs.some(l => l.includes('не прочитан'))).toBe(true);
            expect(logs.join('\n')).not.toContain(INN_IP);
        });

        it('без RedisService кэша и счётчиков нет, запрос работает', async () => {
            dadata.findBankByBic.mockResolvedValue(bankRow);
            const useCase = build();
            await useCase.bank({ domain: DOMAIN, bic: '044525225' }, USER);
            await useCase.bank({ domain: DOMAIN, bic: '044525225' }, USER);
            expect(dadata.findBankByBic).toHaveBeenCalledTimes(2);
        });
    });

    describe('КПП и список по ИНН', () => {
        const branches = (n: number) =>
            Array.from({ length: n }, (_, i) => org(INN, `7707010${10 + i}`));

        it('список по ИНН без КПП кэшируется, филиал берётся из него', async () => {
            const useCase = build(makeRedis());
            dadata.findPartyByInn.mockResolvedValue(branches(3));
            await lookup(useCase);
            const result = await lookup(useCase, {
                inn: INN,
                kpp: '770701011',
            });
            expect(result.items.map(i => i.kpp)).toEqual(['770701011']);
            expect(dadata.findPartyByInn).toHaveBeenCalledTimes(1);
        });

        it('КПП без кэша: в DaData один запрос по ИНН без КПП', async () => {
            const useCase = build(makeRedis());
            dadata.findPartyByInn.mockResolvedValue(branches(3));
            await lookup(useCase, { inn: INN, kpp: '770701010' });
            expect(dadata.findPartyByInn).toHaveBeenCalledWith(INN);
        });

        it('полный список без такого КПП: пустой ответ без нового похода', async () => {
            const useCase = build(makeRedis());
            dadata.findPartyByInn.mockResolvedValue(branches(3));
            const result = await lookup(useCase, {
                inn: INN,
                kpp: '770799999',
            });
            expect(result.items).toEqual([]);
            expect(dadata.findPartyByInn).toHaveBeenCalledTimes(1);
        });

        it('список из 10 записей мог быть обрезан: филиал ищем по КПП и кэшируем', async () => {
            const redis = makeRedis();
            const useCase = build(redis);
            dadata.findPartyByInn
                .mockResolvedValueOnce(branches(10))
                .mockResolvedValueOnce([org(INN, '770799999')]);
            const dto = { inn: INN, kpp: '770799999' };
            const result = await lookup(useCase, dto);
            expect(result.items[0]?.kpp).toBe('770799999');
            expect(dadata.findPartyByInn).toHaveBeenLastCalledWith(INN, {
                kpp: '770799999',
            });
            await lookup(useCase, dto);
            expect(dadata.findPartyByInn).toHaveBeenCalledTimes(2);
        });
    });

    it('одинаковые одновременные запросы объединяются в один поход', async () => {
        const useCase = build(makeRedis());
        let release: (value: OrganizationRequisites[]) => void = () =>
            undefined;
        dadata.findPartyByInn.mockReturnValue(
            new Promise<OrganizationRequisites[]>(resolve => {
                release = resolve;
            }),
        );
        const all = Promise.all([
            lookup(useCase),
            lookup(useCase, { inn: INN }, '2'),
            lookup(useCase, { inn: INN }, '3'),
        ]);
        await new Promise(resolve => setImmediate(resolve));
        release([org(INN)]);
        const results = await all;
        expect(dadata.findPartyByInn).toHaveBeenCalledTimes(1);
        expect(results.every(r => r.items.length === 1)).toBe(true);
    });

    describe('ввод', () => {
        it.each([
            ['пусто', {}],
            ['пустые строки', { inn: '', ogrn: '' }],
            ['короткий ИНН', { inn: '123' }],
            ['ИНН с неверной суммой', { inn: '7707083894' }],
            ['короткий ОГРН', { ogrn: '12' }],
            ['ОГРН с неверной суммой', { ogrn: '1157746123456' }],
            ['ОГРНИП с неверной суммой', { ogrn: '304784806113663' }],
            ['плохой КПП', { inn: INN, kpp: 'bad' }],
        ])('%s: ошибка ввода с кодом, DaData не вызвана', async (_n, dto) => {
            const error = await failure(lookup(build(makeRedis()), dto));
            expect(codeOf(error)).toBe('REQUISITES_INVALID_INPUT');
            expect(dadata.findPartyByInn).not.toHaveBeenCalled();
            expect(dadata.findPartyByOgrn).not.toHaveBeenCalled();
        });

        it('ОГРНИП с верной суммой проходит', async () => {
            dadata.findPartyByOgrn.mockResolvedValue([]);
            await lookup(build(), { ogrn: OGRNIP });
            expect(dadata.findPartyByOgrn).toHaveBeenCalledWith(OGRNIP);
        });

        it.each([undefined, '', '12'])('БИК %j: ошибка ввода', async bic => {
            const error = await failure(
                build().bank({ domain: DOMAIN, bic }, USER),
            );
            expect(codeOf(error)).toBe('REQUISITES_INVALID_INPUT');
        });
    });

    describe('лимиты по промахам кэша', () => {
        const bank = (
            useCase: RequisitesLookupUseCase,
            n: number,
            user = USER,
            domain = DOMAIN,
        ) => useCase.bank({ domain, bic: bicOf(n) }, user);

        beforeEach(() => dadata.findBankByBic.mockResolvedValue(null));

        it('на сотрудника: 31-й промах за минуту отклонён с понятным текстом', async () => {
            const useCase = build(makeRedis());
            for (let i = 0; i < 30; i++) await bank(useCase, i);
            const error = await failure(bank(useCase, 30));
            expect(codeOf(error)).toBe('REQUISITES_RATE_LIMIT');
            expect((error as Error).message).toContain('подождите минуту');
            expect(dadata.findBankByBic).toHaveBeenCalledTimes(30);
            await bank(useCase, 31, 'другой');
        });

        it('на портал за сутки: 1501-й отклонён, другой портал работает', async () => {
            const useCase = build(makeRedis());
            for (let i = 0; i < 1500; i++) await bank(useCase, i, `u${i}`);
            const error = await failure(bank(useCase, 1500, 'x'));
            expect(codeOf(error)).toBe('REQUISITES_RATE_LIMIT');
            expect((error as Error).message).toContain('Лимит портала');
            await bank(useCase, 1501, 'y', 'gsr.bitrix24.ru');
        });

        it('общий за сутки: 9001-й отклонён', async () => {
            const useCase = build(makeRedis());
            for (let i = 0; i < 9000; i++) {
                await bank(useCase, i, `u${i}`, `p${i % 8}.bitrix24.ru`);
            }
            const error = await failure(
                bank(useCase, 9000, 'z', 'last.bitrix24.ru'),
            );
            expect(codeOf(error)).toBe('REQUISITES_RATE_LIMIT');
            expect((error as Error).message).toContain('Общий лимит сервиса');
        }, 60000);

        it('попадание в кэш лимит не расходует', async () => {
            const useCase = build(makeRedis());
            for (let i = 0; i < 100; i++) await bank(useCase, 1);
            expect(dadata.findBankByBic).toHaveBeenCalledTimes(1);
        });

        it('сутки по Москве: срок счётчика до полуночи МСК, ключ с датой МСК', async () => {
            const redis = makeRedis();
            jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
            try {
                jest.setSystemTime(new Date('2026-12-17T21:30:00Z'));
                await bank(build(redis), 1);
            } finally {
                jest.useRealTimers();
            }
            const total = [...redis.ttl.entries()].find(([k]) =>
                k.endsWith(':day:2026-12-18:total'),
            );
            expect(total).toBeDefined();
            expect(total?.[1]).toBe(23 * 3600 + 30 * 60 + 60);
        });

        it('Redis недоступен: не блокируем, предупреждение один раз', async () => {
            const useCase = build(makeRedis(true));
            for (let i = 0; i < 40; i++) await bank(useCase, i);
            expect(dadata.findBankByBic).toHaveBeenCalledTimes(40);
            expect(
                logs.filter(l => l.includes('Счётчики лимитов недоступны')),
            ).toHaveLength(1);
        });
    });

    describe('перевод ошибок библиотеки', () => {
        const run = (error: unknown, redis = makeRedis()) => {
            dadata.findPartyByInn.mockRejectedValue(error);
            return failure(lookup(build(redis)));
        };

        it('ошибка ввода библиотеки: свой текст и код', async () => {
            const error = await run(new DadataValidationError('текст'));
            expect(codeOf(error)).toBe('REQUISITES_INVALID_INPUT');
            expect((error as Error).message).toBe('текст');
        });

        it('429 DaData: всплеск, код лимита', async () => {
            const error = await run(new DadataRateLimitError());
            expect(codeOf(error)).toBe('REQUISITES_RATE_LIMIT');
            expect((error as Error).message).toContain('перегружен');
        });

        it('ключ не настроен: «не настроен» и error в лог', async () => {
            const error = await run(new DadataKeyNotConfiguredError());
            expect(codeOf(error)).toBe('REQUISITES_NOT_CONFIGURED');
            expect(errorSpy).toHaveBeenCalledTimes(1);
        });

        it('403: текст про ключ или суточный лимит DaData', async () => {
            const error = await run(new DadataAuthError(403));
            expect(codeOf(error)).toBe('REQUISITES_UNAVAILABLE');
            expect((error as Error).message).toBe(
                'Сервис реквизитов недоступен: проверьте ключ или суточный лимит DaData',
            );
        });

        it('403 при близком к порогу общем счётчике: текст про лимит', async () => {
            const redis = makeRedis();
            redis.store.set(
                `konstructor:requisites:v1:limit:day:${new Date(
                    Date.now() + 3 * 3600 * 1000,
                )
                    .toISOString()
                    .slice(0, 10)}:total`,
                '8600',
            );
            const error = await run(new DadataAuthError(403), redis);
            expect(codeOf(error)).toBe('REQUISITES_RATE_LIMIT');
            expect((error as Error).message).toContain('Общий лимит сервиса');
        });

        it.each([
            ['таймаут', new DadataNetworkError(true)],
            ['сеть', new DadataNetworkError(false)],
            ['плохой ответ', new DadataBadResponseError('нет suggestions')],
            ['прочий HTTP', new DadataRequestError(500)],
        ])('%s: тихая ошибка REQUISITES_UNAVAILABLE', async (_n, error) => {
            const result = await run(error);
            expect(codeOf(result)).toBe('REQUISITES_UNAVAILABLE');
            expect((result as Error).message).toBe(
                'Сервис реквизитов не отвечает, попробуйте позже',
            );
        });

        it('неизвестная ошибка пробрасывается как есть', async () => {
            const boom = new TypeError('boom');
            expect(await run(boom)).toBe(boom);
        });

        it('сбой пишется в error раз в окно на вид сбоя, дальше warn', async () => {
            const useCase = build();
            dadata.findPartyByInn.mockRejectedValue(new DadataAuthError(401));
            for (let i = 0; i < 3; i++) {
                await failure(lookup(useCase));
            }
            expect(errorSpy).toHaveBeenCalledTimes(1);
            dadata.findPartyByInn.mockRejectedValue(
                new DadataNetworkError(true),
            );
            await failure(lookup(useCase));
            expect(errorSpy).toHaveBeenCalledTimes(2);
        });

        it('ошибка не кэшируется', async () => {
            const redis = makeRedis();
            await run(new DadataNetworkError(true), redis);
            expect(cacheKeys(redis.store)).toHaveLength(0);
        });
    });

    describe('лог и секреты', () => {
        it('ИНН ИП и ОГРНИП маскируются, ИНН организации виден, есть домен и сотрудник', async () => {
            dadata.findPartyByInn.mockResolvedValue([]);
            dadata.findPartyByOgrn.mockResolvedValue([]);
            const useCase = build();
            await lookup(useCase, { inn: INN_IP });
            await lookup(useCase, { inn: INN });
            await lookup(useCase, { ogrn: OGRNIP });
            const text = logs.join('\n');
            expect(text).not.toContain(INN_IP);
            expect(text).not.toContain(OGRNIP);
            expect(text).toContain('inn=7848********');
            expect(text).toContain(`inn=${INN}`);
            expect(text).toContain(`domain=${DOMAIN} user=${USER}`);
            expect(text).toMatch(/count=0 ms=\d+/);
        });

        it('ключ DaData не попадает ни в лог, ни в ответ ошибки', async () => {
            const error = new DadataNetworkError(
                false,
                Object.assign(new Error('connect ECONNREFUSED'), {
                    config: { headers: { Authorization: `Token ${SECRET}` } },
                }),
            );
            dadata.findPartyByInn.mockRejectedValue(error);
            const result = await failure(lookup(build()));
            const dump =
                JSON.stringify(result) + logs.join('\n') + String(result);
            expect(dump).not.toContain(SECRET);
        });
    });
});
