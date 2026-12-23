import { TelegramService } from '@lib/telegram/telegram.service';
import { RedisService } from '@/core/redis/redis.service';
import {
    BitrixCallContext,
    runAsBackground,
    runAsInteractive,
} from '../../context/bitrix-call-context';
import { BitrixRateLimiterService } from '../../rate-limit/bitrix-rate-limiter.service';
import type { BitrixRateLimitOverrides } from '../../rate-limit/bitrix-rate-limiter.config';
import {
    BitrixLaneEnterInput,
    BitrixPortalLaneService,
} from '../../lane/bitrix-portal-lane.service';
import { RedisBitrixLaneStore } from '../../lane/redis-bitrix-lane.store';
import { BitrixCore } from '../bitrix-core.service';
import { BxAuthType } from '../bx-auth-type.enum';

/**
 * Место фона портала в ядре: шаг после слота ограничителя, снятие в
 * finally до паузы и до повтора, выключено — как раньше (план 22.12.2026,
 * шаг 8).
 */

const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const LANE_ON: BitrixRateLimitOverrides = { backgroundLaneEnabled: true };

const httpError = (status: number) =>
    Object.assign(new Error(`Request failed with status code ${status}`), {
        response: { status, data: {} },
    });

/**
 * Ядро с журналом шагов: слот ограничителя, место, запрос, снятие. Место
 * получает тот же журнал (laneOf), чтобы порядок шагов был виден целиком.
 */
const makeCore = (
    responses: unknown[],
    rateLimit?: BitrixRateLimitOverrides,
    laneOf?: (events: string[]) => BitrixPortalLaneService,
) => {
    const events: string[] = [];
    const lane = laneOf?.(events);
    const acquire = jest.fn(() => {
        events.push('acquire');
        return Promise.resolve();
    });
    const core = new BitrixCore(
        {
            sendMessageAdminError: jest.fn().mockResolvedValue(undefined),
        } as unknown as TelegramService,
        BxAuthType.HOOK,
        DOMAIN,
        null,
        'rest/1/key',
        { acquire } as unknown as BitrixRateLimiterService,
        rateLimit,
        lane,
    );
    jest.spyOn(core.logger, 'warn').mockImplementation(() => undefined);
    jest.spyOn(core.logger, 'error').mockImplementation(() => undefined);
    jest.spyOn(core.logger, 'log').mockImplementation(() => undefined);

    const queue = [...responses];
    const post = jest.fn(() => {
        events.push('post');
        const next = queue.shift();
        return next instanceof Error
            ? Promise.reject(next)
            : Promise.resolve({ data: next });
    });
    (
        core as unknown as { axiosInstance: { post: typeof post } }
    ).axiosInstance = { post };
    return { core, events, post };
};

/** Место-заглушка: пишет шаги в общий журнал, помнит класс вызова. */
const fakeLane = (entered: BitrixCallContext[]) => (events: string[]) =>
    ({
        enter: (input: BitrixLaneEnterInput) => {
            events.push('enter');
            entered.push(input.context);
            return Promise.resolve({
                release: () => {
                    events.push('release');
                    return Promise.resolve();
                },
            });
        },
    }) as unknown as BitrixPortalLaneService;

/** Настоящий сервис места поверх Redis-шпиона: видно каждое обращение. */
const spiedRedisLane = () => {
    const getClient = jest.fn(() => ({
        eval: jest.fn().mockResolvedValue('taken'),
    }));
    const redis = { getClient } as unknown as RedisService;
    const lane = new BitrixPortalLaneService(new RedisBitrixLaneStore(redis));
    return { laneOf: () => lane, getClient };
};

describe('BitrixCore.request: место фона портала', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it.each<[string, BitrixRateLimitOverrides | undefined]>([
        ['настройки нет', undefined],
        ['настройка «нет»', { backgroundLaneEnabled: false }],
        ['задан только лимит', { plan: 'enterprise' }],
    ])(
        'выключено (%s) — ни одного обращения к Redis, прежний порядок',
        async (_name, rateLimit) => {
            const { laneOf, getClient } = spiedRedisLane();
            const { core, events } = makeCore(
                [{ result: 1 }],
                rateLimit,
                laneOf,
            );

            await runAsBackground('cron', () => core.request('batch', {}));

            expect(getClient).not.toHaveBeenCalled();
            expect(events).toEqual(['acquire', 'post']);
        },
    );

    it('ядро без сервиса места (как раньше) работает по-старому', async () => {
        const { core, events } = makeCore([{ result: 1 }], LANE_ON);

        await runAsBackground('cron', () => core.request('batch', {}));

        expect(events).toEqual(['acquire', 'post']);
    });

    it('включено, лёгкий метод — мимо места, без Redis', async () => {
        const { laneOf, getClient } = spiedRedisLane();
        const { core, events } = makeCore([{ result: 1 }], LANE_ON, laneOf);

        await runAsBackground('cron', () =>
            core.request('crm.deal.update', {}),
        );

        expect(getClient).not.toHaveBeenCalled();
        expect(events).toEqual(['acquire', 'post']);
    });

    it('включено, тяжёлый фон: место после слота ограничителя, снятие до паузы фона', async () => {
        const entered: BitrixCallContext[] = [];
        const { core, events } = makeCore(
            [{ result: 1, time: { processing: 5 } }],
            LANE_ON,
            fakeLane(entered),
        );

        let done = false;
        const request = runAsBackground('cron', () =>
            core.request('batch', {}),
        ).then(() => {
            done = true;
        });
        await jest.advanceTimersByTimeAsync(0);

        // Ответ пришёл, фон спит после тяжёлого ответа — место уже свободно.
        expect(events).toEqual(['acquire', 'enter', 'post', 'release']);
        expect(done).toBe(false);
        expect(entered[0]).toMatchObject({ callClass: 'background' });

        await jest.advanceTimersByTimeAsync(5_000);
        await request;
        expect(done).toBe(true);
    });

    it('сбой 5xx: место снято в finally ДО паузы повтора, повтор берёт его заново', async () => {
        const { core, events } = makeCore(
            [httpError(500), { result: 1 }],
            LANE_ON,
            fakeLane([]),
        );

        const request = runAsBackground('cron', () =>
            core.request('batch', {}),
        );
        await jest.advanceTimersByTimeAsync(0);

        // Первая попытка упала, ядро ждёт паузу повтора — место свободно.
        expect(events).toEqual(['acquire', 'enter', 'post', 'release']);

        await jest.advanceTimersByTimeAsync(10_000);
        await request;
        expect(events).toEqual([
            'acquire',
            'enter',
            'post',
            'release',
            'acquire',
            'enter',
            'post',
            'release',
        ]);
    });

    it('окончательная ошибка: место снято, ошибка уходит наружу', async () => {
        const { core, events } = makeCore(
            [httpError(400)],
            LANE_ON,
            fakeLane([]),
        );

        await expect(
            runAsBackground('cron', () => core.request('batch', {})),
        ).rejects.toThrow('status code 400');
        expect(events).toEqual(['acquire', 'enter', 'post', 'release']);
    });

    it('человек тоже проходит через место — с классом interactive (отметка «в полёте»)', async () => {
        const entered: BitrixCallContext[] = [];
        const { core, events } = makeCore(
            [{ result: 1 }],
            LANE_ON,
            fakeLane(entered),
        );

        await runAsInteractive('route', () =>
            core.request('crm.item.list', {}),
        );

        expect(entered[0]).toMatchObject({ callClass: 'interactive' });
        expect(events).toEqual(['acquire', 'enter', 'post', 'release']);
    });
});
