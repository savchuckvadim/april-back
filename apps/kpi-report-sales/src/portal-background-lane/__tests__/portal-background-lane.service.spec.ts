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

interface Options {
    /** Ответ SET NX: 'OK' — взято, null — занято. */
    setReply?: 'OK' | null;
    setError?: Error;
    evalError?: Error;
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
    const redis = { getClient: () => ({ set, eval: evalScript }) };
    const service = new PortalBackgroundLaneService(redis as never);
    return { service, set, evalScript };
};

describe('PortalBackgroundLaneService (фоновая полоса портала)', () => {
    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('свободна: SET NX PX на 30 минут по ключу домена, работа выполняется, полоса снимается своим токеном', async () => {
        const { service, set, evalScript } = setup();
        const work = jest.fn(() => Promise.resolve('готово'));

        const result = await service.tryRun(DOMAIN, work);

        expect(result).toEqual({ ran: true, value: 'готово' });
        expect(work).toHaveBeenCalledTimes(1);
        expect(set).toHaveBeenCalledWith(
            KEY,
            expect.any(String),
            'PX',
            30 * 60_000,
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

    it('пока работа идёт, полоса продлевается каждые 10 минут своим токеном; после — нет', async () => {
        jest.useFakeTimers();
        const { service, set, evalScript } = setup();
        let finish: () => void = () => undefined;
        const work = new Promise<void>(resolve => {
            finish = resolve;
        });

        const running = service.tryRun(DOMAIN, () => work);
        await jest.advanceTimersByTimeAsync(10 * 60_000);

        expect(evalScript).toHaveBeenCalledWith(
            PORTAL_LANE_RENEW_SCRIPT,
            1,
            KEY,
            set.mock.calls[0][1],
            String(30 * 60_000),
        );

        finish();
        await running;
        evalScript.mockClear();
        await jest.advanceTimersByTimeAsync(30 * 60_000);
        expect(evalScript).not.toHaveBeenCalled();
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
