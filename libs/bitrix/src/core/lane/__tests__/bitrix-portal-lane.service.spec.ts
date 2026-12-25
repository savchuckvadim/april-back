import { register } from 'prom-client';
import type { BitrixCallContext } from '../../context/bitrix-call-context';
import {
    BITRIX_LANE_PASSED_TOTAL,
    BITRIX_LANE_PASS_REASON,
    BITRIX_LANE_WAIT_SECONDS,
    BitrixLanePassReason,
} from '../../metrics/bitrix-lane-metrics';
import {
    BITRIX_LANE_MAX_WAIT_MS,
    BITRIX_LANE_WAITER_TTL_MS,
    bitrixLaneLeaseMs,
} from '../bitrix-portal-lane.config';
import {
    BitrixLanePass,
    BitrixPortalLaneService,
} from '../bitrix-portal-lane.service';
import { MemoryBitrixLaneStore } from './memory-bitrix-lane.store';

/**
 * Место фона на портале (план 22.12.2026, шаг 8): тяжёлый фон идёт строго
 * по одному и уступает человеку, человек — сразу.
 */

const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const BACKGROUND: BitrixCallContext = {
    callClass: 'background',
    source: 'cron:test',
};
const INTERACTIVE: BitrixCallContext = {
    callClass: 'interactive',
    source: 'route',
};
/** Отчёт из очереди: фон по классу, результат ждёт человек. */
const AWAITED: BitrixCallContext = {
    callClass: 'background',
    source: 'queue:kpi-report',
    awaitedByPerson: true,
};
/** Действие менеджера из очереди: фон по классу, у экрана его не ждут. */
const MANAGER_ACTION: BitrixCallContext = {
    callClass: 'background',
    source: 'queue:sales-hook-lead-to-work',
    managerAction: true,
};
const TIMEOUT_MS = 30_000;

const enterAs = (
    lane: BitrixPortalLaneService,
    context: BitrixCallContext,
    timeoutMs = TIMEOUT_MS,
): Promise<BitrixLanePass> =>
    lane.enter({ domain: DOMAIN, context, timeoutMs });

/** Обещание, про которое видно, исполнилось ли оно. */
const tracked = <T>(promise: Promise<T>) => {
    const state: { done: boolean; value: T | null } = {
        done: false,
        value: null,
    };
    void promise.then(value => {
        state.done = true;
        state.value = value;
    });
    return state;
};

/** Место держит «чужой» фон с заданной арендой. */
const holdSlotFor = (store: MemoryBitrixLaneStore, leaseMs: number) =>
    store.takeSlot({
        domain: DOMAIN,
        token: 'holder',
        nowMs: Date.now(),
        leaseMs,
    });

const passedCount = async (reason: BitrixLanePassReason): Promise<number> => {
    const metric = register.getSingleMetric(BITRIX_LANE_PASSED_TOTAL);
    const values = metric ? (await metric.get()).values : [];
    return values
        .filter(v => v.labels.domain === DOMAIN && v.labels.reason === reason)
        .reduce((sum, v) => sum + v.value, 0);
};

const waitCount = async (): Promise<number> => {
    const metric = register.getSingleMetric(BITRIX_LANE_WAIT_SECONDS);
    const values = metric ? (await metric.get()).values : [];
    return values
        .filter(
            v =>
                v.labels.domain === DOMAIN &&
                (v as { metricName?: string }).metricName ===
                    `${BITRIX_LANE_WAIT_SECONDS}_count`,
        )
        .reduce((sum, v) => sum + v.value, 0);
};

describe('BitrixPortalLaneService', () => {
    let store: MemoryBitrixLaneStore;
    let lane: BitrixPortalLaneService;
    let warn: jest.SpyInstance;

    beforeEach(() => {
        jest.useFakeTimers();
        jest.spyOn(Math, 'random').mockReturnValue(0);
        store = new MemoryBitrixLaneStore();
        lane = new BitrixPortalLaneService(store);
        warn = jest
            .spyOn(
                (lane as unknown as { logger: { warn: () => void } }).logger,
                'warn',
            )
            .mockImplementation(() => undefined);
    });
    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('свободное место фон занимает сразу, release его освобождает', async () => {
        const pass = await enterAs(lane, BACKGROUND);

        expect(store.slotHolder(DOMAIN, Date.now())).not.toBeNull();
        expect(store.queueLength(DOMAIN)).toBe(0);
        await pass.release();
        expect(store.slotHolder(DOMAIN, Date.now())).toBeNull();
    });

    it('фон ждёт, пока место занято другим фоном', async () => {
        const first = await enterAs(lane, BACKGROUND);
        const second = tracked(enterAs(lane, BACKGROUND));

        await jest.advanceTimersByTimeAsync(20_000);
        expect(second.done).toBe(false);

        await first.release();
        await jest.advanceTimersByTimeAsync(400);
        expect(second.done).toBe(true);
    });

    it('фон ждёт, пока у портала тяжёлый запрос человека в полёте', async () => {
        const human = await enterAs(lane, INTERACTIVE);
        const background = tracked(enterAs(lane, BACKGROUND));

        await jest.advanceTimersByTimeAsync(10_000);
        expect(background.done).toBe(false);
        expect(store.slotHolder(DOMAIN, Date.now())).toBeNull();

        await human.release();
        await jest.advanceTimersByTimeAsync(400);
        expect(background.done).toBe(true);
    });

    it('человек идёт сразу, даже когда место занято фоном', async () => {
        await enterAs(lane, BACKGROUND);

        const human = tracked(enterAs(lane, INTERACTIVE));
        // Время не идёт: человек не ждёт ни одного шага опроса.
        await jest.advanceTimersByTimeAsync(0);

        expect(human.done).toBe(true);
        expect(store.interactiveCount(DOMAIN)).toBe(1);
        await human.value?.release();
        expect(store.interactiveCount(DOMAIN)).toBe(0);
    });

    it('отчёт, которого ждёт человек (awaitedByPerson), идёт сразу — мимо крона в очереди и при занятом месте', async () => {
        const holder = await enterAs(lane, BACKGROUND);
        const cron = tracked(enterAs(lane, BACKGROUND));
        await jest.advanceTimersByTimeAsync(1_000);
        expect(cron.done).toBe(false);

        const report = tracked(enterAs(lane, AWAITED));
        // Время не идёт: отчёт не ждёт ни места, ни крона впереди.
        await jest.advanceTimersByTimeAsync(0);

        expect(report.done).toBe(true);
        expect(store.interactiveCount(DOMAIN)).toBe(1);
        // Крон по-прежнему первый в очереди, отчёт в неё не вставал.
        expect(store.queueLength(DOMAIN)).toBe(1);
        await report.value?.release();
        await holder.release();
        await jest.advanceTimersByTimeAsync(400);
        expect(cron.done).toBe(true);
    });

    it('действие менеджера (managerAction) идёт сразу — мимо крона в очереди и при занятом месте', async () => {
        await enterAs(lane, BACKGROUND);
        const cron = tracked(enterAs(lane, BACKGROUND));
        await jest.advanceTimersByTimeAsync(1_000);

        const action = tracked(enterAs(lane, MANAGER_ACTION));
        await jest.advanceTimersByTimeAsync(0);

        expect(action.done).toBe(true);
        expect(store.interactiveCount(DOMAIN)).toBe(1);
        expect(cron.done).toBe(false);
        expect(store.queueLength(DOMAIN)).toBe(1);
    });

    it('пока летит отчёт, которого ждёт человек, обычный фон не начинает', async () => {
        const report = await enterAs(lane, AWAITED);
        const cron = tracked(enterAs(lane, BACKGROUND));

        await jest.advanceTimersByTimeAsync(10_000);
        expect(cron.done).toBe(false);

        await report.release();
        await jest.advanceTimersByTimeAsync(400);
        expect(cron.done).toBe(true);
    });

    it('отчёт не уступает интерактиву — чтению задач того же отчёта (П17б)', async () => {
        await enterAs(lane, INTERACTIVE);

        const report = tracked(enterAs(lane, AWAITED));
        await jest.advanceTimersByTimeAsync(0);

        expect(report.done).toBe(true);
        expect(store.interactiveCount(DOMAIN)).toBe(2);
    });

    it('фон, который стал нужен человеку посреди ожидания, выходит из очереди и идёт сразу', async () => {
        await enterAs(lane, INTERACTIVE);
        // Дочитка: обычный фон, но контекст — общий объект её работы.
        const topUp: BitrixCallContext = { ...BACKGROUND };
        const waiting = tracked(enterAs(lane, topUp));
        await jest.advanceTimersByTimeAsync(1_000);
        expect(waiting.done).toBe(false);
        expect(store.queueLength(DOMAIN)).toBe(1);

        // Отчёт присоединился к дочитке и ждёт её.
        topUp.awaitedByPerson = true;
        await jest.advanceTimersByTimeAsync(400);

        expect(waiting.done).toBe(true);
        expect(store.queueLength(DOMAIN)).toBe(0);
        expect(store.interactiveCount(DOMAIN)).toBe(2);
        await waiting.value?.release();
        expect(store.interactiveCount(DOMAIN)).toBe(1);
    });

    it('аренда протухает: место упавшего процесса освобождается само', async () => {
        // Первый занял место и «упал» — release не будет никогда.
        await enterAs(lane, BACKGROUND, 10_000);
        const leaseMs = bitrixLaneLeaseMs(10_000);
        const next = tracked(enterAs(lane, BACKGROUND));

        await jest.advanceTimersByTimeAsync(leaseMs - 1_000);
        expect(next.done).toBe(false);

        await jest.advanceTimersByTimeAsync(1_500);
        expect(next.done).toBe(true);
    });

    it('отметка человека тоже протухает: упавший запрос не держит фон', async () => {
        await enterAs(lane, INTERACTIVE, 10_000);
        const background = tracked(enterAs(lane, BACKGROUND));

        await jest.advanceTimersByTimeAsync(bitrixLaneLeaseMs(10_000) + 500);
        expect(background.done).toBe(true);
    });

    it('аренда фона короче таймаута попытки фона (300 с) и не больше 2 минут', () => {
        expect(bitrixLaneLeaseMs(30_000)).toBe(35_000);
        expect(bitrixLaneLeaseMs(300_000)).toBe(120_000);
        expect(bitrixLaneLeaseMs(Number.NaN)).toBe(120_000);
    });

    it('предел ожидания 10 мин: фон идёт без места с предупреждением', async () => {
        // Место держат дольше предела ожидания.
        await holdSlotFor(store, 3_600_000);
        const before = await passedCount(BITRIX_LANE_PASS_REASON.waitLimit);
        const waiting = tracked(enterAs(lane, BACKGROUND));

        await jest.advanceTimersByTimeAsync(BITRIX_LANE_MAX_WAIT_MS - 1_000);
        expect(waiting.done).toBe(false);

        await jest.advanceTimersByTimeAsync(1_500);
        expect(waiting.done).toBe(true);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('идёт без места'),
        );
        expect(await passedCount(BITRIX_LANE_PASS_REASON.waitLimit)).toBe(
            before + 1,
        );
        // Ушедший без места вышел из очереди и чужое место не снимает.
        expect(store.queueLength(DOMAIN)).toBe(0);
        await waiting.value?.release();
        expect(store.slotHolder(DOMAIN, Date.now())).toBe('holder');
    });

    it('голодание фона при непрерывном потоке людей ограничено пределом ожидания', async () => {
        // Люди идут без перерыва: отметка «в полёте» не пропадает.
        await store.markInteractive({
            domain: DOMAIN,
            token: 'people',
            nowMs: Date.now(),
            leaseMs: 3_600_000,
        });
        const background = tracked(enterAs(lane, BACKGROUND));

        await jest.advanceTimersByTimeAsync(BITRIX_LANE_MAX_WAIT_MS - 1_000);
        expect(background.done).toBe(false);
        await jest.advanceTimersByTimeAsync(1_500);
        expect(background.done).toBe(true);
    });

    it('Redis упал — фон и человек идут без очереди, сразу', async () => {
        store.failing = true;
        const before = await passedCount(
            BITRIX_LANE_PASS_REASON.redisUnavailable,
        );

        const background = await enterAs(lane, BACKGROUND);
        const human = await enterAs(lane, INTERACTIVE);

        await expect(background.release()).resolves.toBeUndefined();
        await expect(human.release()).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('без очереди'),
        );
        expect(
            await passedCount(BITRIX_LANE_PASS_REASON.redisUnavailable),
        ).toBe(before + 1);
    });

    it('Redis упал посреди ожидания — ждущий идёт без очереди', async () => {
        await enterAs(lane, BACKGROUND);
        const waiting = tracked(enterAs(lane, BACKGROUND));
        await jest.advanceTimersByTimeAsync(1_000);
        expect(waiting.done).toBe(false);

        store.failing = true;
        await jest.advanceTimersByTimeAsync(400);
        expect(waiting.done).toBe(true);
    });

    it('Redis упал посреди ожидания — уже прошедшее ожидание попадает в гистограмму', async () => {
        await enterAs(lane, BACKGROUND);
        const before = await waitCount();
        const waiting = tracked(enterAs(lane, BACKGROUND));
        await jest.advanceTimersByTimeAsync(4_000);

        store.failing = true;
        await jest.advanceTimersByTimeAsync(400);

        expect(waiting.done).toBe(true);
        expect(await waitCount()).toBe(before + 1);
    });

    it('ошибка Redis при снятии не ломает запрос; повторный release — без действий', async () => {
        const pass = await enterAs(lane, BACKGROUND);
        store.failing = true;

        await expect(pass.release()).resolves.toBeUndefined();
        store.failing = false;
        const spy = jest.spyOn(store, 'releaseSlot');
        await pass.release();
        expect(spy).not.toHaveBeenCalled();
    });

    it('ждущие проходят по порядку прихода (FIFO), а не по тому, кто раньше спросил', async () => {
        const holder = await enterAs(lane, BACKGROUND);
        const order: string[] = [];
        const record = (name: string) => (pass: BitrixLanePass) => {
            order.push(name);
            return pass;
        };

        // B пришёл в 0 мс и опрашивает на 250, 500, 750…; C — в 100 мс,
        // опрашивает на 350, 600… Место освобождается в 520 мс: первым после
        // этого спросит C (600 мс), но очередь за B.
        const b = enterAs(lane, BACKGROUND).then(record('B'));
        await jest.advanceTimersByTimeAsync(100);
        const c = enterAs(lane, BACKGROUND).then(record('C'));
        await jest.advanceTimersByTimeAsync(420);
        await holder.release();

        await jest.advanceTimersByTimeAsync(300);
        expect(order).toEqual(['B']);

        await (await b).release();
        await jest.advanceTimersByTimeAsync(400);
        expect(order).toEqual(['B', 'C']);
        await (await c).release();
    });

    it('ждущий из упавшего процесса не держит голову очереди', async () => {
        const holder = await enterAs(lane, BACKGROUND);
        // «Призрак» встал в очередь первым и больше не опрашивает.
        await store.takeSlot({
            domain: DOMAIN,
            token: 'ghost',
            nowMs: Date.now(),
            leaseMs: 30_000,
        });
        const live = tracked(enterAs(lane, BACKGROUND));
        await holder.release();

        await jest.advanceTimersByTimeAsync(BITRIX_LANE_WAITER_TTL_MS - 1_000);
        expect(live.done).toBe(false);
        await jest.advanceTimersByTimeAsync(1_500);
        expect(live.done).toBe(true);
    });

    it('ожидание места попадает в метрику', async () => {
        const before = await waitCount();

        await (await enterAs(lane, BACKGROUND)).release();

        expect(await waitCount()).toBe(before + 1);
    });
});
