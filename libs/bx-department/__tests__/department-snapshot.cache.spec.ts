import { Logger } from '@nestjs/common';
import dayjs from 'dayjs';
import Redis from 'ioredis';
import { EDepartamentGroup } from '@lib/portal-lib/portal/interfaces/portal.interface';
import {
    CALL_CLASS,
    CallClass,
    getCallContext,
    runAsBackground,
    runAsCallSource,
    runAsInteractive,
} from '@/core/call-context';
import { BitrixOperatingResetBook } from '@lib/bitrix/core/operation-limit/bitrix-operating-reset.book';
import { BitrixOperationLimitPolicy } from '@lib/bitrix/core/operation-limit/bitrix-operation-limit.policy';
import { BxDepartmentResponseDto } from '../dto/bx-department.dto';
import {
    DepartmentSnapshotBuild,
    DepartmentSnapshotCache,
    REFRESH_RETRY_AFTER_MS,
} from '../services/department-snapshot.cache';

/**
 * Кэш снимков отдела: утром вчерашний снимок отдаётся сразу, сегодняшний
 * собирается в фоне; одновременные запросы ждут одну сборку.
 */
const DOMAIN = 'example.bitrix24.ru';
const TODAY = dayjs('2026-10-05T09:00:00');
const MODE = { isMultiple: false, multipleTag: null };
const REF = { domain: DOMAIN, group: EDepartamentGroup.sales, mode: MODE };
const KEY_TODAY = `department_${DOMAIN}_1005_sales_single_v4`;
const KEY_YESTERDAY = `department_${DOMAIN}_1004_sales_single_v4`;

const snapshotOf = (marker: number): BxDepartmentResponseDto =>
    ({
        department: {
            department: marker,
            generalDepartment: [],
            childrenDepartments: [],
            allUsers: [],
            isMultiple: true,
            multipleTag: 'устаревший',
        },
    }) as unknown as BxDepartmentResponseDto;

const flush = () => new Promise(resolve => setImmediate(resolve));

const makeStand = () => {
    const store = new Map<string, string>();
    const redis = {
        get: jest.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
        set: jest.fn((key: string, value: string) => {
            store.set(key, value);
            return Promise.resolve('OK');
        }),
    };
    const warn = jest.fn();
    const cache = new DepartmentSnapshotCache(
        redis as unknown as Redis,
        { warn } as unknown as Logger,
        () => TODAY,
    );
    const classes: CallClass[] = [];
    const build = jest.fn((): Promise<DepartmentSnapshotBuild> => {
        classes.push(getCallContext().callClass);
        return Promise.resolve({ snapshot: snapshotOf(5), ttlSec: 172800 });
    });
    const put = (key: string, marker: number) =>
        store.set(key, JSON.stringify(snapshotOf(marker)));
    return { cache, redis, store, build, classes, warn, put };
};

describe('DepartmentSnapshotCache', () => {
    afterEach(() => jest.restoreAllMocks());

    it('снимок дня есть — отдаётся без сборки, режим из БД, а не из записи', async () => {
        const stand = makeStand();
        stand.put(KEY_TODAY, 1);

        const result = await stand.cache.get(REF, stand.build);

        expect(stand.build).not.toHaveBeenCalled();
        expect(result.department.department).toBe(1);
        expect(result.department.isMultiple).toBe(false);
        expect(result.department.multipleTag).toBeNull();
    });

    it('утро: вчерашний отдаётся сразу, сегодняшний собирается в фоне', async () => {
        const stand = makeStand();
        stand.put(KEY_YESTERDAY, 2);

        const result = await runAsInteractive('test', () =>
            stand.cache.get(REF, stand.build),
        );
        await flush();

        expect(result.department.department).toBe(2);
        expect(stand.build).toHaveBeenCalledTimes(1);
        // Обход структуры не встаёт в очередь Битрикса впереди менеджеров.
        expect(stand.classes).toEqual([CALL_CLASS.background]);
        expect(stand.redis.set).toHaveBeenCalledWith(
            KEY_TODAY,
            expect.any(String),
            'EX',
            172800,
        );
    });

    it('кэша нет вовсе — сборка в запросе, запись со сроком из сборки', async () => {
        const stand = makeStand();

        const result = await runAsInteractive('test', () =>
            stand.cache.get(REF, stand.build),
        );

        expect(result.department.department).toBe(5);
        expect(stand.classes).toEqual([CALL_CLASS.interactive]);
        expect(stand.store.has(KEY_TODAY)).toBe(true);
    });

    it('одновременные запросы без кэша ждут одну сборку', async () => {
        const stand = makeStand();

        const results = await Promise.all([
            stand.cache.get(REF, stand.build),
            stand.cache.get(REF, stand.build),
            stand.cache.get(REF, stand.build),
        ]);

        expect(stand.build).toHaveBeenCalledTimes(1);
        expect(results.map(r => r.department.department)).toEqual([5, 5, 5]);
    });

    it('утренняя волна запросов запускает одну фоновую сборку', async () => {
        const stand = makeStand();
        stand.put(KEY_YESTERDAY, 2);

        await Promise.all([
            stand.cache.get(REF, stand.build),
            stand.cache.get(REF, stand.build),
        ]);
        await flush();

        expect(stand.build).toHaveBeenCalledTimes(1);
    });

    it('фоновая сборка упала — следующие пять минут вчерашний без новых попыток', async () => {
        const stand = makeStand();
        stand.put(KEY_YESTERDAY, 2);
        stand.build.mockRejectedValue(new Error('Битрикс не отвечает'));
        const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);

        await stand.cache.get(REF, stand.build);
        await flush();
        await stand.cache.get(REF, stand.build);
        await flush();

        expect(stand.build).toHaveBeenCalledTimes(1);
        expect(stand.warn).toHaveBeenCalledTimes(1);

        now.mockReturnValue(1_000_000 + REFRESH_RETRY_AFTER_MS);
        const result = await stand.cache.get(REF, stand.build);
        await flush();

        expect(result.department.department).toBe(2);
        expect(stand.build).toHaveBeenCalledTimes(2);
    });

    it('сброс кэша: ни вчерашний, ни сегодняшний не читаются', async () => {
        const stand = makeStand();
        stand.put(KEY_TODAY, 1);

        const result = await stand.cache.get(REF, stand.build, true);

        expect(stand.redis.get).not.toHaveBeenCalled();
        expect(result.department.department).toBe(5);
    });

    describe('сборку ждут ручки — ядро Битрикса не ждёт ей сброса лимита времени метода', () => {
        /**
         * Решение настоящей политики лимита времени по контексту сборки:
         * user.get закрыт, сброс известен и через 7 минут. Фону без
         * признака HTTP положена пауза 7 мин + 1 с — ручка, подхватившая
         * такую сборку, висела бы столько же.
         */
        const makePolicyStand = () => {
            const stand = makeStand();
            const clock = Date.now();
            const book = new BitrixOperatingResetBook();
            book.remember(DOMAIN, 'user.get', clock + 7 * 60_000);
            const policy = new BitrixOperationLimitPolicy(
                { domain: DOMAIN, logger: { warn: jest.fn() } },
                book,
                () => clock,
            );
            const limit = {
                response: {
                    status: 429,
                    data: { error: 'OPERATION_TIME_LIMIT' },
                },
            };
            const pauseHere = (): number | null | undefined =>
                policy.onFailure('user.get', limit, {
                    context: getCallContext(),
                    retriesLeft: 2,
                    waitedForReset: false,
                    refuseBlockedBatch: false,
                })?.pauseMs;
            const pauses: (number | null | undefined)[] = [];
            stand.build.mockImplementation(() => {
                pauses.push(pauseHere());
                return Promise.resolve({
                    snapshot: snapshotOf(5),
                    ttlSec: 172800,
                });
            });
            return { ...stand, pauses, pauseHere };
        };

        it('проверка стенда: тот же фон вне сборки паузу получил бы', () => {
            const stand = makePolicyStand();

            expect(runAsBackground('cron:x', () => stand.pauseHere())).toBe(
                7 * 60_000 + 1_000,
            );
        });

        it('утро: фоновая пересборка (её подхватит запрос со сбросом кэша) — без паузы', async () => {
            const stand = makePolicyStand();
            stand.put(KEY_YESTERDAY, 2);

            await runAsInteractive('POST bx/department/structure', () =>
                stand.cache.get(REF, stand.build),
            );
            await flush();

            expect(stand.pauses).toEqual([null]);
        });

        it('сборку начал крон (снимка нет) — без паузы: её ждут все открытия приложения', async () => {
            const stand = makePolicyStand();

            await runAsCallSource(
                'cron:call-report-scan',
                'Крон: разбор звонков',
                () => stand.cache.get(REF, stand.build),
            );

            expect(stand.pauses).toEqual([null]);
        });
    });

    it('запись не той формы — как будто её нет', async () => {
        const stand = makeStand();
        stand.store.set(KEY_TODAY, JSON.stringify({ поломанный: 'кеш' }));

        const result = await stand.cache.get(REF, stand.build);

        expect(stand.build).toHaveBeenCalledTimes(1);
        expect(result.department.department).toBe(5);
    });
});
