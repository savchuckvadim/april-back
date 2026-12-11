import { AxiosError } from 'axios';
import { of, throwError } from 'rxjs';
import { AprilConnectHttpTransport } from '../april-connect-http.transport';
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

    it('HTTP 500 — ошибка запроса со статусом', async () => {
        const { transport } = setup({ status: 500 });
        const error = await transport.post('/x', {}).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(AprilConnectRequestError);
        expect((error as AprilConnectRequestError).httpStatus).toBe(500);
    });

    it('таймаут — сетевая ошибка с пометкой timeout', async () => {
        const { transport } = setup(new AxiosError('timeout', 'ECONNABORTED'));
        const error = await transport.post('/x', {}).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(AprilConnectNetworkError);
        expect((error as AprilConnectNetworkError).timeout).toBe(true);
    });

    it('обрыв сети — сетевая ошибка без пометки timeout', async () => {
        const { transport } = setup(new AxiosError('refused', 'ECONNREFUSED'));
        const error = await transport.post('/x', {}).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(AprilConnectNetworkError);
        expect((error as AprilConnectNetworkError).timeout).toBe(false);
    });
});
