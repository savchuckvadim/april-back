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
    headers: Record<string, string> = { host: 'back:3000' },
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
                makeRequest('172.18.0.5', {
                    host: 'back:3000',
                    'x-forwarded-for': '1.1.1.1',
                }),
            ),
        ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('публичный Host (через nginx) -> 404', async () => {
        const controller = new MetricsController();
        await expect(
            controller.index(
                response,
                makeRequest('172.18.0.5', {
                    host: 'api.kpi-sales.april-app.ru',
                }),
            ),
        ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('в журнал попадает причина отказа', async () => {
        const controller = new MetricsController();
        const warn = jest
            .spyOn(
                (controller as unknown as { logger: { warn: () => void } })
                    .logger,
                'warn',
            )
            .mockImplementation(() => undefined);
        await controller
            .index(
                response,
                makeRequest('172.18.0.5', {
                    host: 'api.kpi-sales.april-app.ru',
                }),
            )
            .catch(() => undefined);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('Host "api.kpi-sales.april-app.ru"'),
        );
    });

    it('отказ пишется в журнал не чаще раза в минуту на адрес и причину', async () => {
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

    describe('лимит журнала отказов', () => {
        const spyWarn = (controller: MetricsController): jest.SpyInstance =>
            jest
                .spyOn(
                    (controller as unknown as { logger: { warn: () => void } })
                        .logger,
                    'warn',
                )
                .mockImplementation(() => undefined);

        it('один адрес, разные Host -> один warn за окно', async () => {
            const controller = new MetricsController();
            const warn = spyWarn(controller);
            for (const host of ['a.ru', 'b.ru', 'c.ru']) {
                await controller
                    .index(response, makeRequest('172.18.0.5', { host }))
                    .catch(() => undefined);
            }
            expect(warn).toHaveBeenCalledTimes(1);
        });

        it('разные типы причин -> по warn на каждый', async () => {
            const controller = new MetricsController();
            const warn = spyWarn(controller);
            const requests = [
                makeRequest('172.18.0.5', { host: 'a.ru' }),
                makeRequest('172.18.0.5', {
                    host: 'back',
                    'x-real-ip': '1.1.1.1',
                }),
                makeRequest('8.8.8.8'),
            ];
            for (const req of requests) {
                await controller.index(response, req).catch(() => undefined);
            }
            expect(warn).toHaveBeenCalledTimes(3);
        });

        it('вызов без request -> 404 и один warn с причиной «нет запроса»', async () => {
            const controller = new MetricsController();
            const warn = spyWarn(controller);
            await expect(controller.index(response)).rejects.toBeInstanceOf(
                NotFoundException,
            );
            expect(warn).toHaveBeenCalledTimes(1);
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining('адрес unknown, причина: нет запроса'),
            );
        });
    });
});
