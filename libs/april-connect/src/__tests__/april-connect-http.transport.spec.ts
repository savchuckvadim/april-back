import { AxiosError } from 'axios';
import { of, throwError } from 'rxjs';
import { AprilConnectHttpTransport } from '../april-connect-http.transport';
import { fakeRuntime } from './retry.fakes';
import {
    AprilConnectAuthError,
    AprilConnectNetworkError,
    AprilConnectRequestError,
    AprilConnectValidationError,
} from '../april-connect.errors';

const credentials = { baseUrl: 'https://april-garant.ru', apiKey: 'secret' };

function setup(response: { status: number; data?: unknown } | Error) {
    const post = jest.fn(() =>
        response instanceof Error ? throwError(() => response) : of(response),
    );
    const settings = {
        getCredentials: jest.fn(() => Promise.resolve(credentials)),
    };
    const transport = new AprilConnectHttpTransport(
        { post } as never,
        settings as never,
        fakeRuntime().runtime,
    );
    return { transport, post };
}

describe('AprilConnectHttpTransport', () => {
    it('шлёт POST на адрес из настроек с ключом в X-API-Key и отдаёт тело', async () => {
        const { transport, post } = setup({ status: 200, data: { items: [] } });

        await expect(
            transport.post('/api/pay/links/batch', { items: [] }),
        ).resolves.toEqual({ items: [] });

        expect(post).toHaveBeenCalledWith(
            'https://april-garant.ru/api/pay/links/batch',
            { items: [] },
            expect.objectContaining({
                headers: expect.objectContaining({
                    'X-API-Key': 'secret',
                }) as unknown,
            }),
        );
    });

    it.each([401, 403])('HTTP %i — ошибка ключа', async status => {
        const { transport } = setup({ status });
        const error = await transport.post('/x', {}).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(AprilConnectAuthError);
        expect((error as AprilConnectAuthError).httpStatus).toBe(status);
    });

    it('HTTP 422 — ошибка данных счёта с полями из ответа FastAPI', async () => {
        const { transport } = setup({
            status: 422,
            data: {
                detail: [
                    {
                        loc: ['body', 'items', 0, 'amount'],
                        msg: 'Input should be greater than 0',
                        type: 'greater_than',
                    },
                ],
            },
        });
        const error = await transport.post('/x', {}).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(AprilConnectValidationError);
        expect((error as AprilConnectValidationError).issues).toHaveLength(1);
        expect((error as Error).message).toContain(
            'body.items.0.amount — Input should be greater than 0',
        );
    });

    it('HTTP 422 без detail — ошибка данных без подробностей, не падение', async () => {
        const { transport } = setup({ status: 422, data: 'oops' });
        const error = await transport.post('/x', {}).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(AprilConnectValidationError);
        expect((error as AprilConnectValidationError).issues).toEqual([]);
    });

    it.each([
        ['строка вместо списка', 'Forbidden by rule'],
        ['элемент без loc', [{ msg: 'нет loc', type: 'x' }]],
        ['элемент не объект', [null, 5, 'просто текст']],
        ['loc не массив, msg не строка', [{ loc: 'body', msg: 42 }]],
        ['loc с мусором внутри', [{ loc: ['body', {}, null, 3], msg: 'm' }]],
    ])(
        'HTTP 422 с мусором в detail (%s) — ошибка данных, не TypeError',
        async (_name, detail) => {
            const { transport } = setup({ status: 422, data: { detail } });
            const error = await transport
                .post('/x', {})
                .catch((e: unknown) => e);
            expect(error).toBeInstanceOf(AprilConnectValidationError);
            expect((error as Error).message).toContain(
                'Сервер оплат не принял',
            );
        },
    );

    it('HTTP 422: из мусора берётся, что удалось разобрать', async () => {
        const { transport } = setup({
            status: 422,
            data: {
                detail: [
                    { loc: ['body', {}, 3], msg: 'm' },
                    { msg: 'без loc' },
                ],
            },
        });
        const error = (await transport
            .post('/x', {})
            .catch((e: unknown) => e)) as AprilConnectValidationError;
        expect(error.issues[0].loc).toEqual(['body', 3]);
        expect(error.message).toContain('body.3 — m');
        expect(error.message).toContain('без loc');
    });

    it('HTTP 500 — ошибка запроса со статусом', async () => {
        const { transport } = setup({ status: 500 });
        const error = await transport.post('/x', {}).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(AprilConnectRequestError);
        expect((error as AprilConnectRequestError).httpStatus).toBe(500);
    });

    it('таймаут — сетевая ошибка с пометкой timeout', async () => {
        const original = new AxiosError('timeout', 'ECONNABORTED');
        const { transport } = setup(original);
        const error = await transport.post('/x', {}).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(AprilConnectNetworkError);
        expect((error as AprilConnectNetworkError).timeout).toBe(true);
        expect((error as AprilConnectNetworkError).cause).toMatchObject({
            message: 'timeout',
            code: 'ECONNABORTED',
        });
    });

    it('обрыв сети — сетевая ошибка без пометки timeout', async () => {
        const original = new AxiosError('refused', 'ECONNREFUSED');
        const { transport } = setup(original);
        const error = await transport.post('/x', {}).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(AprilConnectNetworkError);
        expect((error as AprilConnectNetworkError).timeout).toBe(false);
        const cause = (error as AprilConnectNetworkError).cause;
        expect(cause).toBeInstanceOf(Error);
        expect(cause).not.toBe(original);
    });

    it('конфиг запроса: ключ в заголовке, таймаут, без редиректов', async () => {
        const { transport, post } = setup({ status: 200, data: {} });
        await transport.post('/x', {});
        const config = (post.mock.calls[0] as unknown[])[2] as Record<
            string,
            unknown
        >;
        expect(config.maxRedirects).toBe(0);
        expect(config.timeout).toBe(8_000);
        expect(config.headers).toMatchObject({
            'X-API-Key': 'secret',
            'Content-Type': 'application/json',
        });
    });

    it.each([301, 307, 308])(
        'редирект %i — ошибка запроса с понятным текстом, без ключа',
        async status => {
            const { transport } = setup({ status });
            const error = await transport
                .post('/x', {})
                .catch((e: unknown) => e);
            expect(error).toBeInstanceOf(AprilConnectRequestError);
            expect((error as Error).message).toContain('перенаправлением');
            expect((error as Error).message).not.toContain('secret');
        },
    );

    it.each([400, 409])(
        'HTTP %i со строковым detail — текст сохраняется в ошибке запроса',
        async status => {
            const { transport } = setup({
                status,
                data: { detail: 'Invoice already paid' },
            });
            const error = await transport
                .post('/x', {})
                .catch((e: unknown) => e);
            expect(error).toBeInstanceOf(AprilConnectRequestError);
            expect((error as AprilConnectRequestError).detail).toBe(
                'Invoice already paid',
            );
            expect((error as Error).message).toContain('Invoice already paid');
        },
    );

    it('HTTP 422 с detail-объектом {msg} — текст не теряется', async () => {
        const { transport } = setup({
            status: 422,
            data: { detail: { msg: 'Сайт не найден' } },
        });
        const error = await transport.post('/x', {}).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(AprilConnectValidationError);
        expect((error as Error).message).toContain('Сайт не найден');
    });
});
