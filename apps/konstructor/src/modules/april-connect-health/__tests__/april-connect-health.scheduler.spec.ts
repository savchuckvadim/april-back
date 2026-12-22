import { Logger } from '@nestjs/common';
import type {
    AprilConnectHealthClient,
    AprilConnectHealthReport,
} from '@lib/april-connect';
import {
    APRIL_CONNECT_HEALTH_RECHECK_HINT,
    formatAprilConnectHealthAlert,
} from '../april-connect-health.alert';
import {
    APRIL_CONNECT_HEALTH_CRON,
    APRIL_CONNECT_HEALTH_CRON_NAME,
    AprilConnectHealthScheduler,
} from '../april-connect-health.scheduler';

/** Ключ метаданных @Cron в @nestjs/schedule (schedule.constants). */
const SCHEDULE_CRON_OPTIONS = 'SCHEDULE_CRON_OPTIONS';

function report(
    patch: Partial<AprilConnectHealthReport> = {},
): AprilConnectHealthReport {
    return {
        checkedAt: '2026-12-22T06:00:00.000Z',
        durationMs: 420,
        server: 'april-garant.ru',
        configured: true,
        ok: true,
        error: null,
        health: {
            ok: true,
            httpStatus: 200,
            version: '2.4.1',
            serverTime: '2026-12-22T06:00:00Z',
            error: null,
            durationMs: 120,
        },
        ready: {
            ok: true,
            httpStatus: 200,
            checks: [
                { name: 'config', ok: true, detail: null },
                { name: 'db', ok: true, detail: null },
                { name: 'yookassa', ok: true, detail: null },
            ],
            error: null,
            durationMs: 400,
        },
        ...patch,
    };
}

const READY_FAILED = report({
    ok: false,
    ready: {
        ok: false,
        httpStatus: 503,
        checks: [
            { name: 'config', ok: true, detail: null },
            { name: 'db', ok: true, detail: null },
            { name: 'yookassa', ok: false, detail: 'GET /v3/me: timeout 3s' },
        ],
        error: 'Сервер не готов (HTTP 503), не прошли проверки: yookassa',
        durationMs: 3100,
    },
});

function setup(check: () => Promise<AprilConnectHealthReport>) {
    const client = { check: jest.fn(check) };
    const scheduler = new AprilConnectHealthScheduler(
        client as unknown as AprilConnectHealthClient,
    );
    return { scheduler, client };
}

describe('AprilConnectHealthScheduler', () => {
    let error: jest.SpyInstance;
    let debug: jest.SpyInstance;
    beforeEach(() => {
        error = jest
            .spyOn(Logger.prototype, 'error')
            .mockImplementation(() => undefined);
        debug = jest
            .spyOn(Logger.prototype, 'debug')
            .mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('крон раз в день в 09:00 по Москве, имя konstructor-april-connect-health', () => {
        const tick = (
            AprilConnectHealthScheduler.prototype as unknown as Record<
                string,
                object
            >
        ).tick;
        const options = Reflect.getMetadata(SCHEDULE_CRON_OPTIONS, tick) as {
            cronTime: string;
            name: string;
            timeZone: string;
        };
        expect(options).toMatchObject({
            cronTime: APRIL_CONNECT_HEALTH_CRON,
            name: APRIL_CONNECT_HEALTH_CRON_NAME,
            timeZone: 'Europe/Moscow',
        });
        expect(APRIL_CONNECT_HEALTH_CRON).toBe('0 0 9 * * *');
        expect(APRIL_CONNECT_HEALTH_CRON_NAME).toBe(
            'konstructor-april-connect-health',
        );
    });

    it('сбой — одна тревога в Telegram: что упало, сервер, время', async () => {
        const { scheduler } = setup(() => Promise.resolve(READY_FAILED));

        await scheduler.tick();

        expect(error).toHaveBeenCalledTimes(1);
        const [message, meta] = error.mock.calls[0] as [string, unknown];
        expect(meta).toEqual({ telegram: true });
        expect(message).toContain('april-garant.ru');
        expect(message).toContain('22.12.2026');
        expect(message).toContain('09:00');
        expect(message).toContain('/api/ready');
        expect(message).toContain('HTTP 503');
        expect(message).toContain('yookassa: GET /v3/me: timeout 3s');
        expect(message).toContain('/api/health: в порядке');
        expect(message).toContain(APRIL_CONNECT_HEALTH_RECHECK_HINT);
        expect(APRIL_CONNECT_HEALTH_RECHECK_HINT).toBe(
            'Повторить проверку: админка → Настройки → «Прокси и ключи AI» → «Сервер оплат СБП (april-garant.ru)».',
        );
    });

    it('всё зелёное — тишина (только debug)', async () => {
        const { scheduler, client } = setup(() => Promise.resolve(report()));

        await scheduler.tick();

        expect(client.check).toHaveBeenCalledTimes(1);
        expect(error).not.toHaveBeenCalled();
        expect(debug).toHaveBeenCalledTimes(1);
    });

    it('ключ не задан — функция выключена: без тревоги, debug', async () => {
        const { scheduler } = setup(() =>
            Promise.resolve(
                report({
                    configured: false,
                    ok: false,
                    server: null,
                    error: 'Ключ april-connect не задан в настройках',
                }),
            ),
        );

        await scheduler.tick();

        expect(error).not.toHaveBeenCalled();
        expect(debug).toHaveBeenCalledWith(
            expect.stringContaining('ключ april-connect не задан'),
        );
    });

    it('ошибка внутри крона не выходит наружу', async () => {
        const { scheduler } = setup(() =>
            Promise.reject(new Error('неожиданно')),
        );

        await expect(scheduler.tick()).resolves.toBeUndefined();
        expect(error).toHaveBeenCalledWith(
            expect.stringContaining('неожиданно'),
            { telegram: true },
        );
    });
});

describe('formatAprilConnectHealthAlert', () => {
    it('health упал — его причина и HTTP-код', () => {
        const text = formatAprilConnectHealthAlert(
            report({
                ok: false,
                health: {
                    ok: false,
                    httpStatus: 401,
                    version: null,
                    serverTime: null,
                    error: 'Сервер не принял ключ (HTTP 401)',
                    durationMs: 50,
                },
            }),
        );
        expect(text).toContain('/api/health: Сервер не принял ключ (HTTP 401)');
        expect(text).toContain('/api/ready: в порядке (HTTP 200)');
    });

    it('сервер не опрашивался (адрес отклонён) — причина вместо путей', () => {
        const text = formatAprilConnectHealthAlert(
            report({
                ok: false,
                server: null,
                error: 'Адрес сервера оплат отклонён: нужен https',
            }),
        );
        expect(text).toContain('Сервер: адрес не прочитан');
        expect(text).toContain(
            'Сервер не опрашивался: Адрес сервера оплат отклонён',
        );
        expect(text).not.toContain('/api/health');
    });
});
