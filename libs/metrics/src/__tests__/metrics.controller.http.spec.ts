import 'reflect-metadata';
import { type INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Counter, register } from 'prom-client';
import request from 'supertest';
import type { App } from 'supertest/types';
import { GlobalExceptionFilter } from '@lib/core';
import { IS_PUBLIC_KEY } from '@lib/auth/config/auth.constants';
import { MetricsController } from '../metrics.controller';

const METRICS_PATH = '/api/metrics';
const MISSING_PATH = '/api/no-such-route';
const PROBE_METRIC = 'metrics_http_spec_probe_total';

/**
 * Ручка целиком, как в приложении: контроллер (настоящий, с @Public), общий
 * фильтр ошибок. Контроллер вешаем на префикс api/metrics, чтобы путь был
 * тот же, что у боевой ручки; любой другой путь — несуществующий маршрут.
 */
describe('GET /api/metrics: доступ по Host и заголовкам прокси', () => {
    let app: INestApplication;
    let consoleLog: jest.SpyInstance;

    beforeAll(() => {
        // Общий регистр prom-client пуст без MetricsModule — кладём пробную метрику.
        new Counter({ name: PROBE_METRIC, help: 'probe' }).inc();
    });

    afterAll(() => {
        register.removeSingleMetric(PROBE_METRIC);
    });

    beforeEach(async () => {
        consoleLog = jest.spyOn(console, 'log').mockImplementation();
        const moduleRef = await Test.createTestingModule({
            controllers: [MetricsController],
        }).compile();
        app = moduleRef.createNestApplication({ logger: false });
        app.setGlobalPrefix(METRICS_PATH.slice(1));
        app.useGlobalFilters(new GlobalExceptionFilter());
        await app.init();
    });

    afterEach(async () => {
        await app.close();
        consoleLog.mockRestore();
    });

    const get = (path: string, headers: Record<string, string>) =>
        request(app.getHttpServer() as App)
            .get(path)
            .set(headers);

    it('ручка помечена @Public (мимо JWT-гарда)', () => {
        const reflector = new Reflector();
        expect(
            reflector.get<boolean>(
                IS_PUBLIC_KEY,
                Object.getOwnPropertyDescriptor(
                    MetricsController.prototype,
                    'index',
                )?.value as () => unknown,
            ),
        ).toBe(true);
    });

    it('Host back:3000 без заголовков прокси -> 200 и текст метрик', async () => {
        const response = await get(METRICS_PATH, { Host: 'back:3000' });
        expect(response.status).toBe(200);
        expect(response.headers['content-type']).toContain('text/plain');
        expect(response.text).toContain(PROBE_METRIC);
    });

    it('публичный Host (nginx с $host) -> 404', async () => {
        const response = await get(METRICS_PATH, {
            Host: 'api.kpi-sales.april-app.ru',
        });
        expect(response.status).toBe(404);
        expect(response.text).not.toContain(PROBE_METRIC);
    });

    it('Host по умолчанию nginx (127.0.0.1:PORT) -> 404', async () => {
        const response = await get(METRICS_PATH, { Host: '127.0.0.1:3005' });
        expect(response.status).toBe(404);
    });

    it('X-Forwarded-For даже с Host back -> 404', async () => {
        const response = await get(METRICS_PATH, {
            Host: 'back:3000',
            'X-Forwarded-For': '203.0.113.7',
        });
        expect(response.status).toBe(404);
    });

    it('тело 404 такое же, как у несуществующей ручки', async () => {
        const denied = await get(METRICS_PATH, {
            Host: 'api.kpi-sales.april-app.ru',
        });
        const missing = await get(MISSING_PATH, { Host: 'back:3000' });
        expect(missing.status).toBe(404);
        const normalize = (text: string, path: string): string =>
            text.split(path).join('<path>');
        expect(JSON.parse(normalize(denied.text, METRICS_PATH))).toEqual(
            JSON.parse(normalize(missing.text, MISSING_PATH)),
        );
        expect(denied.body).toEqual({
            resultCode: expect.anything() as unknown,
            message: `Cannot GET ${METRICS_PATH}`,
        });
    });
});
