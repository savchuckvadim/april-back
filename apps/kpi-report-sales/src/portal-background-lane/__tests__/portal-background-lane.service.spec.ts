import { Logger } from '@nestjs/common';
import {
    PORTAL_LANE_RELEASE_SCRIPT,
    PORTAL_LANE_RENEW_SCRIPT,
    PortalBackgroundLaneService,
} from '../services/portal-background-lane.service';

/**
 * Фоновая полоса портала в Redis: SET NX PX без ожидания, снятие в finally
 * только своим токеном, продление, пока работа идёт.
 */

const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const KEY = `kpi-report-sales:background-lane:${DOMAIN}`;
const WAITER_KEY = `kpi-report-sales:background-lane-waiter:${DOMAIN}`;

interface Options {
    /** Ответ SET NX: 'OK' — взято, null — занято. */
    setReply?: 'OK' | null;
    setError?: Error;
    evalError?: Error;
    /** Есть метка «ждёт очереди» (exists вернёт 1). */
    waiter?: boolean;
    /** Сбой снятия метки «ждёт» (del бросает). */
    delError?: Error;
}

const setup = (options: Options = {}) => {
    const set = jest.fn<Promise<unknown>, unknown[]>(() =>
        options.setError
            ? Promise.reject(options.setError)
            : Promise.resolve(
                  options.setReply === undefined ? 'OK' : options.setReply,
              ),
    );
    const evalScript = jest.fn<Promise<unknown>, unknown[]>(() =>
        options.evalError
            ? Promise.reject(options.evalError)
            : Promise.resolve(1),
    );
    const exists = jest.fn(() => Promise.resolve(options.waiter ? 1 : 0));
    const del = jest.fn(() =>
        options.delError
            ? Promise.reject(options.delError)
            : Promise.resolve(1),
    );
    const redis = {
        getClient: () => ({ set, eval: evalScript, exists, del }),
    };
    const service = new PortalBackgroundLaneService(redis as never);
    return { service, set, evalScript, exists, del };
};

describe('PortalBackgroundLaneService (фоновая полоса портала)', () => {
    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('свободна: SET NX PX на 2 минуты по ключу домена, работа выполняется, полоса снимается своим токеном', async () => {
        const { service, set, evalScript } = setup();
        const work = jest.fn(() => Promise.resolve('готово'));

        const result = await service.tryRun(DOMAIN, work);

        expect(result).toEqual({ ran: true, value: 'готово' });
        expect(work).toHaveBeenCalledTimes(1);
        expect(set).toHaveBeenCalledWith(
            KEY,
            expect.any(String),
            'PX',
            2 * 60_000,
            'NX',
        );
        const token = set.mock.calls[0][1];
        expect(evalScript).toHaveBeenCalledWith(
            PORTAL_LANE_RELEASE_SCRIPT,
            1,
            KEY,
            token,
        );
    });

    it('занята: работа не вызывается, снятия нет', async () => {
        const { service, evalScript } = setup({ setReply: null });
        const work = jest.fn(() => Promise.resolve(1));

        const result = await service.tryRun(DOMAIN, work);

        expect(result).toEqual({ ran: false });
        expect(work).not.toHaveBeenCalled();
        expect(evalScript).not.toHaveBeenCalled();
    });

    it('работа упала — полоса всё равно снята, ошибка летит дальше', async () => {
        const { service, evalScript } = setup();

        await expect(
            service.tryRun(DOMAIN, () => Promise.reject(new Error('сбой'))),
        ).rejects.toThrow('сбой');

        expect(evalScript).toHaveBeenCalledWith(
            PORTAL_LANE_RELEASE_SCRIPT,
            1,
            KEY,
            expect.any(String),
        );
    });

    it('сбой Redis при взятии — исключение, работа не вызывается', async () => {
        const { service } = setup({ setError: new Error('redis down') });
        const work = jest.fn(() => Promise.resolve(1));

        await expect(service.tryRun(DOMAIN, work)).rejects.toThrow(
            'redis down',
        );
        expect(work).not.toHaveBeenCalled();
    });

    it('сбой снятия не бросает (полоса истечёт сама), итог работы цел', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const { service } = setup({ evalError: new Error('нет связи') });

        const result = await service.tryRun(DOMAIN, () => Promise.resolve(7));

        expect(result).toEqual({ ran: true, value: 7 });
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('не снята'));
    });

    it('пока работа идёт, полоса продлевается каждые 30 секунд своим токеном; после — нет', async () => {
        jest.useFakeTimers();
        const { service, set, evalScript } = setup();
        let finish: () => void = () => undefined;
        const work = new Promise<void>(resolve => {
            finish = resolve;
        });

        const running = service.tryRun(DOMAIN, () => work);
        await jest.advanceTimersByTimeAsync(30_000);

        expect(evalScript).toHaveBeenCalledWith(
            PORTAL_LANE_RENEW_SCRIPT,
            1,
            KEY,
            set.mock.calls[0][1],
            String(2 * 60_000),
        );

        finish();
        await running;
        evalScript.mockClear();
        await jest.advanceTimersByTimeAsync(30 * 60_000);
        expect(evalScript).not.toHaveBeenCalled();
    });

    it('очерёдность: занято + queueIfBusy — оставляется метка «ждёт» на 3 минуты, работа не идёт', async () => {
        const { service, set } = setup({ setReply: null });
        const work = jest.fn(() => Promise.resolve(1));

        const result = await service.tryRun(DOMAIN, work, {
            queueIfBusy: true,
        });

        expect(result).toEqual({ ran: false });
        expect(work).not.toHaveBeenCalled();
        expect(set).toHaveBeenLastCalledWith(
            WAITER_KEY,
            expect.any(String),
            'PX',
            3 * 60_000,
        );
    });

    it('очерёдность: занято без queueIfBusy — метки нет', async () => {
        const { service, set } = setup({ setReply: null });
        await service.tryRun(DOMAIN, () => Promise.resolve(1));
        expect(set).toHaveBeenCalledTimes(1);
    });

    it('очерёдность: есть метка «ждёт» — уступающая сторона полосу не берёт (SET не вызывается)', async () => {
        const { service, set, exists } = setup({ waiter: true });
        const work = jest.fn(() => Promise.resolve(1));

        const result = await service.tryRun(DOMAIN, work, {
            yieldToQueue: true,
        });

        expect(result).toEqual({ ran: false });
        expect(exists).toHaveBeenCalledWith(WAITER_KEY);
        expect(set).not.toHaveBeenCalled();
        expect(work).not.toHaveBeenCalled();
    });

    it('очерёдность: метки нет — уступающая сторона работает как обычно', async () => {
        const { service } = setup();
        const result = await service.tryRun(DOMAIN, () => Promise.resolve(5), {
            yieldToQueue: true,
        });
        expect(result).toEqual({ ran: true, value: 5 });
    });

    it('очерёдность: ждавшая сторона, взяв полосу, снимает свою метку; без queueIfBusy метку не трогают', async () => {
        const waiting = setup();
        await waiting.service.tryRun(DOMAIN, () => Promise.resolve(1), {
            queueIfBusy: true,
        });
        expect(waiting.del).toHaveBeenCalledWith(WAITER_KEY);

        const plain = setup();
        await plain.service.tryRun(DOMAIN, () => Promise.resolve(1));
        expect(plain.del).not.toHaveBeenCalled();
    });

    it('сбой снятия метки «ждёт» — предупреждение, работа идёт, полоса снята своим токеном', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const { service, evalScript, set } = setup({
            delError: new Error('нет связи'),
        });
        const work = jest.fn(() => Promise.resolve(5));

        const result = await service.tryRun(DOMAIN, work, {
            queueIfBusy: true,
        });

        expect(result).toEqual({ ran: true, value: 5 });
        expect(work).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('метка ожидания'),
        );
        const token = set.mock.calls[0][1];
        expect(evalScript).toHaveBeenCalledWith(
            PORTAL_LANE_RELEASE_SCRIPT,
            1,
            KEY,
            token,
        );
    });

    it('предельный срок удержания: через час продление прекращается с предупреждением', async () => {
        jest.useFakeTimers();
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const { service, evalScript } = setup();
        void service.tryRun(DOMAIN, () => new Promise(() => undefined));

        await jest.advanceTimersByTimeAsync(59 * 60_000);
        expect(evalScript).toHaveBeenCalledTimes(118);
        expect(warn).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(60_000);

        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('предельного срока'),
        );
        evalScript.mockClear();
        await jest.advanceTimersByTimeAsync(60 * 60_000);
        expect(evalScript).not.toHaveBeenCalled();
    });

    it('процесс убит посреди прохода: полоса освобождается сама не позже чем через 2 минуты', async () => {
        jest.useFakeTimers();
        // Redis со сроком ключа: первый процесс «умер» — его таймеры не идут.
        let expiresAt = 0;
        const redis = {
            getClient: () => ({
                set: (
                    _key: string,
                    _token: string,
                    _px: string,
                    ttlMs: number,
                ) => {
                    if (Date.now() < expiresAt) return Promise.resolve(null);
                    expiresAt = Date.now() + ttlMs;
                    return Promise.resolve('OK');
                },
                eval: () => Promise.resolve(1),
                exists: () => Promise.resolve(0),
                del: () => Promise.resolve(1),
            }),
        };
        const killed = new PortalBackgroundLaneService(redis as never);
        void killed.tryRun(DOMAIN, () => new Promise(() => undefined));
        await jest.advanceTimersByTimeAsync(0);
        jest.clearAllTimers();

        const next = new PortalBackgroundLaneService(redis as never);
        const work = jest.fn(() => Promise.resolve('дочитка'));
        await jest.advanceTimersByTimeAsync(60_000);
        expect(await next.tryRun(DOMAIN, work)).toEqual({ ran: false });
        await jest.advanceTimersByTimeAsync(60_000);
        expect(await next.tryRun(DOMAIN, work)).toEqual({
            ran: true,
            value: 'дочитка',
        });
    });

    it('остановка процесса снимает живую полосу', async () => {
        const { service, evalScript } = setup();
        const running = service.tryRun(
            DOMAIN,
            () => new Promise(() => undefined),
        );
        // Дать SET NX пройти.
        await Promise.resolve();
        await Promise.resolve();

        await service.onModuleDestroy();

        expect(evalScript).toHaveBeenCalledWith(
            PORTAL_LANE_RELEASE_SCRIPT,
            1,
            KEY,
            expect.any(String),
        );
        void running;
    });
});
