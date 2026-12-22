import { Logger } from '@nestjs/common';
import {
    AxiosError,
    AxiosHeaders,
    type InternalAxiosRequestConfig,
} from 'axios';
import { type Observable, of, throwError } from 'rxjs';
import { inspect } from 'util';
import { AprilConnectHttpTransport } from '../april-connect-http.transport';
import {
    AprilConnectInsecureBaseUrlError,
    AprilConnectKeyNotConfiguredError,
} from '../april-connect.errors';
import {
    APRIL_CONNECT_KEY_NOT_SET_REASON,
    AprilConnectHealthClient,
} from '../health.client';
import * as publicApi from '../index';
import { fakeRuntime } from './retry.fakes';

const KEY = 'SECRET-KEY-777';
const BASE_URL = 'https://april-garant.ru';

type Reply = { status: number; data?: unknown } | Error;

const HEALTH_OK: Reply = {
    status: 200,
    data: { status: 'ok', version: '2.4.1', time: '2026-12-22T06:00:00Z' },
};
const READY_OK: Reply = {
    status: 200,
    data: {
        status: 'ok',
        checks: {
            config: { ok: true },
            db: { ok: true, detail: '4 ms' },
            yookassa: { ok: true },
        },
    },
};

/** Сетевая ошибка axios, какой её отдаёт сеть: в config сидит ключ. */
function netError(code: string): AxiosError {
    const config = {
        headers: new AxiosHeaders({ 'X-API-Key': KEY }),
    } as InternalAxiosRequestConfig;
    return new AxiosError(`connect ${code}`, code, config);
}

/**
 * Сервер-заглушка: ответы по очереди для каждого пути; последний ответ
 * повторяется, если очередь кончилась.
 */
function setup(
    replies: { health?: Reply[]; ready?: Reply[] },
    credentials: () => Promise<{ baseUrl: string; apiKey: string }> = () =>
        Promise.resolve({ baseUrl: BASE_URL, apiKey: KEY }),
) {
    const queues = {
        health: [...(replies.health ?? [HEALTH_OK])],
        ready: [...(replies.ready ?? [READY_OK])],
    };
    const get = jest.fn((url: string): Observable<unknown> => {
        const queue = url.endsWith('/api/health')
            ? queues.health
            : queues.ready;
        const reply = queue.length > 1 ? queue.shift() : queue[0];
        return reply instanceof Error
            ? throwError(() => reply)
            : of({ headers: {}, ...reply });
    });
    const settings = { getCredentials: jest.fn(credentials) };
    const transport = new AprilConnectHttpTransport(
        { get, post: jest.fn() } as never,
        settings as never,
        fakeRuntime().runtime,
    );
    const client = new AprilConnectHealthClient(settings as never, transport);
    const calls = (path: string) =>
        get.mock.calls.filter(([url]) => url === `${BASE_URL}${path}`).length;
    return { client, get, settings, calls };
}

describe('AprilConnectHealthClient', () => {
    let warn: jest.SpyInstance;
    beforeEach(() => {
        warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
    });
    afterEach(() => warn.mockRestore());

    it('всё в порядке: оба пути GET с ключом, отчёт зелёный, сервер — только хост', async () => {
        const { client, get, calls } = setup({});

        const report = await client.check();

        expect(report).toMatchObject({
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
            },
            ready: {
                ok: true,
                httpStatus: 200,
                error: null,
                checks: [
                    { name: 'config', ok: true, detail: null },
                    { name: 'db', ok: true, detail: '4 ms' },
                    { name: 'yookassa', ok: true, detail: null },
                ],
            },
        });
        expect(new Date(report.checkedAt).toISOString()).toBe(report.checkedAt);
        expect(report.durationMs).toBeGreaterThanOrEqual(0);
        expect(calls('/api/health')).toBe(1);
        expect(calls('/api/ready')).toBe(1);
        expect(get).toHaveBeenCalledWith(
            `${BASE_URL}/api/health`,
            expect.objectContaining({
                maxRedirects: 0,
                headers: expect.objectContaining({
                    'X-API-Key': KEY,
                }) as unknown,
            }),
        );
    });

    it('503 от /api/ready — законный ответ: проверки из тела, без повтора', async () => {
        const { client, calls } = setup({
            ready: [
                {
                    status: 503,
                    data: {
                        status: 'fail',
                        checks: [
                            { name: 'config', ok: true },
                            { name: 'db', ok: true },
                            {
                                name: 'yookassa',
                                ok: false,
                                error: 'GET /v3/me: timeout 3s',
                            },
                        ],
                    },
                },
            ],
        });

        const report = await client.check();

        expect(report.ok).toBe(false);
        expect(report.health.ok).toBe(true);
        expect(report.ready).toMatchObject({
            ok: false,
            httpStatus: 503,
            checks: [
                { name: 'config', ok: true, detail: null },
                { name: 'db', ok: true, detail: null },
                {
                    name: 'yookassa',
                    ok: false,
                    detail: 'GET /v3/me: timeout 3s',
                },
            ],
        });
        expect(report.ready.error).toContain('yookassa');
        expect(report.ready.error).toContain('503');
        expect(calls('/api/ready')).toBe(1);
        expect(warn).not.toHaveBeenCalled();
    });

    it('мусорное тело не роняет проверку: HTTP-код решает, лишнее пропускается', async () => {
        const longText = 'x'.repeat(500);
        const { client } = setup({
            health: [{ status: 200, data: '<html>nginx</html>' }],
            ready: [
                {
                    status: 503,
                    data: {
                        checks: {
                            config: 'ok',
                            db: 42,
                            cache: { foo: 1 },
                            yookassa: { status: 'fail', message: longText },
                            '': { ok: true },
                        },
                    },
                },
            ],
        });

        const report = await client.check();

        expect(report.health).toMatchObject({
            ok: true,
            httpStatus: 200,
            version: null,
            serverTime: null,
        });
        expect(report.ready.checks.map(check => check.name)).toEqual([
            'config',
            'yookassa',
        ]);
        expect(report.ready.checks[1].detail?.length).toBeLessThanOrEqual(200);

        const garbage = setup({ ready: [{ status: 503, data: null }] });
        const second = await garbage.client.check();
        expect(second.ready).toMatchObject({
            ok: false,
            httpStatus: 503,
            checks: [],
        });
        expect(second.ready.error).toContain('по ответу не понять');
    });

    it('проверки на верхнем уровне тела (без поля checks) тоже находятся', async () => {
        const { client } = setup({
            ready: [
                {
                    status: 503,
                    data: {
                        status: 'fail',
                        version: '2.4.1',
                        db: { ok: false, detail: 'connection refused' },
                        yookassa: { ok: true },
                    },
                },
            ],
        });
        const report = await client.check();
        expect(report.ready.checks).toEqual([
            { name: 'db', ok: false, detail: 'connection refused' },
            { name: 'yookassa', ok: true, detail: null },
        ]);
    });

    it('сеть падает дважды, потом ответ — проверка зелёная', async () => {
        const { client, calls } = setup({
            health: [netError('ECONNRESET'), netError('ECONNRESET'), HEALTH_OK],
            ready: [netError('EAI_AGAIN'), { status: 502, data: {} }, READY_OK],
        });

        const report = await client.check();

        expect(report.ok).toBe(true);
        expect(calls('/api/health')).toBe(3);
        expect(calls('/api/ready')).toBe(3);
    });

    it('сеть падает всегда: отчёт красный с причиной, без исключения, ключа нет нигде', async () => {
        const { client, calls } = setup({
            health: [netError('ECONNREFUSED')],
            ready: [netError('ECONNABORTED')],
        });

        const report = await client.check();

        expect(report.ok).toBe(false);
        expect(report.health).toMatchObject({
            ok: false,
            httpStatus: null,
            error: 'Сервер недоступен (сетевая ошибка ECONNREFUSED)',
        });
        expect(report.ready).toMatchObject({
            ok: false,
            httpStatus: null,
            checks: [],
            error: 'Сервер не ответил вовремя (таймаут)',
        });
        expect(calls('/api/health')).toBe(3);
        expect(JSON.stringify(report)).not.toContain(KEY);
        expect(inspect(report, { depth: 10 })).not.toContain(KEY);
    });

    it('401 — «сервер не принял ключ», без повтора', async () => {
        const { client, calls } = setup({
            health: [{ status: 401, data: { detail: 'Invalid API key' } }],
            ready: [{ status: 401, data: { detail: 'Invalid API key' } }],
        });

        const report = await client.check();

        expect(report.ok).toBe(false);
        expect(report.health).toMatchObject({
            ok: false,
            httpStatus: 401,
            error: 'Сервер не принял ключ (HTTP 401)',
        });
        expect(report.ready).toMatchObject({ ok: false, httpStatus: 401 });
        expect(calls('/api/health')).toBe(1);
        expect(calls('/api/ready')).toBe(1);
    });

    it('ключа нет — запросов нет, configured=false и понятная причина', async () => {
        const { client, get } = setup({}, () =>
            Promise.reject(new AprilConnectKeyNotConfiguredError()),
        );

        const report = await client.check();

        expect(get).not.toHaveBeenCalled();
        expect(report).toMatchObject({
            configured: false,
            ok: false,
            server: null,
            error: APRIL_CONNECT_KEY_NOT_SET_REASON,
            health: { ok: false, httpStatus: null },
            ready: { ok: false, httpStatus: null, checks: [] },
        });
        expect(report.error).toContain('Ключ april-connect не задан');
    });

    it('адрес отклонён или настройки не прочитаны — ключ задан, но сервер не опрашивался', async () => {
        const insecure = setup({}, () =>
            Promise.reject(new AprilConnectInsecureBaseUrlError('нужен https')),
        );
        const report = await insecure.client.check();
        expect(insecure.get).not.toHaveBeenCalled();
        expect(report).toMatchObject({ configured: true, ok: false });
        expect(report.error).toContain('нужен https');

        const broken = setup({}, () => Promise.reject(new Error('db down')));
        await expect(broken.client.check()).resolves.toMatchObject({
            configured: true,
            ok: false,
            error: 'Настройки сервера оплат не прочитаны: db down',
        });
    });

    it('ключ, присланный сервером эхом в теле, в отчёт не попадает', async () => {
        const { client } = setup({
            health: [{ status: 200, data: { version: `v-${KEY}` } }],
            ready: [
                {
                    status: 503,
                    data: {
                        checks: { db: { ok: false, detail: `key=${KEY}` } },
                    },
                },
            ],
        });
        const report = await client.check();
        expect(JSON.stringify(report)).not.toContain(KEY);
        expect(report.ready.checks[0].detail).toBe('key=***');
    });

    describe('ключ на границе обреза: ни целиком, ни началом', () => {
        /** Начало ключа: столько бы осталось, если бы обрез шёл до вычистки. */
        const KEY_HEAD = KEY.slice(0, 4);
        const expectNoKeyPart = (report: unknown) => {
            const text = JSON.stringify(report);
            expect(text).not.toContain(KEY);
            expect(text).not.toContain(KEY_HEAD);
            expect(inspect(report, { depth: 10 })).not.toContain(KEY_HEAD);
        };

        it('detail и error проверок (обрез 200), имя проверки, version и time (обрез 64)', async () => {
            const { client } = setup({
                health: [
                    {
                        status: 200,
                        data: {
                            version: `${'v'.repeat(55)}${KEY}`,
                            time: `${'t'.repeat(60)}${KEY}`,
                        },
                    },
                ],
                ready: [
                    {
                        status: 503,
                        data: {
                            checks: [
                                {
                                    name: 'db',
                                    ok: false,
                                    detail: `${'d'.repeat(195)}${KEY}`,
                                },
                                {
                                    name: 'yookassa',
                                    ok: false,
                                    error: `${'e'.repeat(190)}${KEY} хвост`,
                                },
                                {
                                    name: `${'n'.repeat(60)}${KEY}`,
                                    ok: false,
                                },
                            ],
                        },
                    },
                ],
            });

            const report = await client.check();

            expectNoKeyPart(report);
            expect(report.health.version).toBe(`${'v'.repeat(55)}***`);
            expect(report.health.serverTime).toBe(`${'t'.repeat(60)}***`);
            expect(report.ready.checks[0].detail).toBe(`${'d'.repeat(195)}***`);
            expect(report.ready.checks[1].detail).toBe(
                `${'e'.repeat(190)}*** хвост`,
            );
            expect(report.ready.checks[2].name).toBe(`${'n'.repeat(60)}***`);
            expect(report.ready.error).not.toContain(KEY_HEAD);
        });

        it('detail ответа с ошибкой (обрез в транспорте и в причине)', async () => {
            const { client } = setup({
                health: [
                    {
                        status: 500,
                        data: { detail: `${'x'.repeat(150)}${KEY}` },
                    },
                ],
                ready: [
                    {
                        status: 400,
                        data: { detail: `${'y'.repeat(290)}${KEY}` },
                    },
                ],
            });

            const report = await client.check();

            expectNoKeyPart(report);
            expect(report.health.httpStatus).toBe(500);
            expect(report.health.error).toContain('***');
            expect(report.ready.httpStatus).toBe(400);
        });
    });

    it('клиент и типы отчёта — в публичном API библиотеки', () => {
        expect(publicApi.AprilConnectHealthClient).toBe(
            AprilConnectHealthClient,
        );
    });
});
