import { NotFoundException } from '@nestjs/common';
import { Request, Response } from 'express';
import { MetricsController } from '../metrics.controller';

jest.mock('@willsoto/nestjs-prometheus', () => ({
    PrometheusController: class {
        index(): Promise<string> {
            return Promise.resolve('metrics');
        }
    },
}));
jest.mock('@lib/auth', () => ({ Public: () => () => undefined }));

const makeRequest = (
    address: string | undefined,
    headers: Record<string, string> = {},
): Request =>
    ({ socket: { remoteAddress: address }, headers }) as unknown as Request;

const response = {} as Response;

describe('MetricsController', () => {
    it('внутренний запрос получает метрики', async () => {
        const controller = new MetricsController();
        await expect(
            controller.index(response, makeRequest('172.18.0.5')),
        ).resolves.toBe('metrics');
    });

    it('внешний запрос получает 404', async () => {
        const controller = new MetricsController();
        await expect(
            controller.index(response, makeRequest('8.8.8.8')),
        ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('через прокси (x-forwarded-for) -> 404', async () => {
        const controller = new MetricsController();
        await expect(
            controller.index(
                response,
                makeRequest('172.18.0.5', { 'x-forwarded-for': '1.1.1.1' }),
            ),
        ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('отказ пишется в журнал не чаще раза в минуту на адрес', async () => {
        const controller = new MetricsController();
        const warn = jest
            .spyOn(
                (controller as unknown as { logger: { warn: () => void } })
                    .logger,
                'warn',
            )
            .mockImplementation(() => undefined);
        for (let i = 0; i < 3; i++) {
            await controller
                .index(response, makeRequest('8.8.8.8'))
                .catch(() => undefined);
        }
        await controller
            .index(response, makeRequest('9.9.9.9'))
            .catch(() => undefined);
        expect(warn).toHaveBeenCalledTimes(2);
    });
});
