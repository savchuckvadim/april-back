import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { of, throwError } from 'rxjs';
import { APIOnlineClient } from '../client/api-online.client';

const settings: Record<string, string> = {
    API_ONLINE_URL: 'https://online.example/api',
    API_ONLINE_KEY: 'test-key',
};

const createClient = (request: jest.Mock) =>
    new APIOnlineClient(
        { request } as unknown as HttpService,
        {
            get: (name: string) => settings[name],
        } as unknown as ConfigService,
    );

const load = (request: jest.Mock) =>
    createClient(request).request(
        'post',
        'getportal',
        { domain: 'test.bitrix24.ru' },
        'portal',
    );

describe('APIOnlineClient', () => {
    it('отдаёт данные под именем из запроса и не ждёт ответа дольше потолка', async () => {
        const request = jest.fn(() =>
            of({ status: 200, data: { resultCode: 0, portal: { id: 7 } } }),
        );

        await expect(load(request)).resolves.toEqual({
            resultCode: 0,
            message: 'success',
            data: { id: 7 },
        });
        expect(request).toHaveBeenCalledWith(
            expect.objectContaining({
                method: 'post',
                url: 'https://online.example/api/getportal',
                data: { domain: 'test.bitrix24.ru' },
                timeout: 30_000,
            }),
        );
    });

    it('ответ без нужных данных — неудача', async () => {
        const body = { resultCode: 1, message: 'portal not found' };
        const request = jest.fn(() => of({ status: 200, data: body }));

        await expect(load(request)).resolves.toEqual({
            resultCode: 1,
            message: 'Invalid data',
            data: body,
        });
    });

    it('сбой сети не бросает исключение: причина в message', async () => {
        const request = jest.fn(() =>
            throwError(() => new Error('timeout of 30000ms exceeded')),
        );

        await expect(load(request)).resolves.toEqual({
            resultCode: 1,
            message: 'timeout of 30000ms exceeded',
        });
    });
});
