import 'reflect-metadata';
import { type INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import * as bodyParser from 'body-parser';
import request from 'supertest';
import type { App } from 'supertest/types';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import { GlobalExceptionFilter, ResponseInterceptor } from '@lib/core';
import { IS_PUBLIC_KEY } from '@lib/auth/config/auth.constants';
import { FirstLoadMetricsHttpModule } from '../first-load-metrics-http.module';
import { FirstLoadMetricsService } from '../first-load-metrics.service';
import { FirstLoadController } from '../first-load.controller';

const PATH = '/api/telemetry/first-load';
const HONEST = {
    front: 'konstructor',
    page: 'start',
    result: 'shown',
    delivery: 'none',
    source: 'server',
    seconds: 3.2,
    stages: [{ stage: 'entry-shown', seconds: 3.2 }],
};

/** Ручка целиком: префикс, общий пайп, фильтр и разбор тела — как в бою. */
describe('POST /api/telemetry/first-load', () => {
    let app: INestApplication;
    let accept: jest.SpyInstance;

    beforeAll(async () => {
        const moduleRef = await Test.createTestingModule({
            imports: [FirstLoadMetricsHttpModule],
        }).compile();
        app = moduleRef.createNestApplication({ logger: false });
        app.useGlobalPipes(createGlobalValidationPipe());
        app.setGlobalPrefix('api');
        app.useGlobalInterceptors(new ResponseInterceptor());
        app.useGlobalFilters(new GlobalExceptionFilter());
        app.use(bodyParser.json({ limit: '150mb' }));
        app.use(bodyParser.urlencoded({ limit: '150mb', extended: true }));
        await app.init();
        accept = jest.spyOn(app.get(FirstLoadMetricsService), 'accept');
    });

    beforeEach(() => accept.mockClear());
    afterAll(() => app.close());

    const post = () => request(app.getHttpServer() as App).post(PATH);
    const received = () =>
        (accept.mock.calls as [{ body: unknown }][]).map(([{ body }]) => body);

    it('открытая: @Public мимо JWT-гарда', () => {
        const handler = Object.getOwnPropertyDescriptor(
            FirstLoadController.prototype,
            'report',
        )?.value as () => unknown;
        expect(new Reflector().get<boolean>(IS_PUBLIC_KEY, handler)).toBe(true);
    });

    it('JSON — 204 без тела', async () => {
        const response = await post().send(HONEST);
        expect(response.status).toBe(204);
        expect(response.text).toBe('');
        expect(received()).toEqual([HONEST]);
    });

    it('text/plain с JSON внутри (navigator.sendBeacon) — 204, тело дошло', async () => {
        const response = await post()
            .set('Content-Type', 'text/plain;charset=UTF-8')
            .send(JSON.stringify(HONEST));
        expect(response.status).toBe(204);
        expect(received()).toEqual([JSON.stringify(HONEST)]);
    });

    it.each([
        ['незнакомые значения', { front: 'x', page: 'y' }],
        ['поля не тех типов', { front: { toString: null }, seconds: 'abc' }],
        ['массив', [1, 2, 3]],
        ['пустой объект', {}],
    ])('%s — 204, а не 400 от общего пайпа', async (_, body) => {
        expect((await post().send(body)).status).toBe(204);
    });

    it('без тела, с негодным токеном и с текстом-мусором — 204', async () => {
        expect((await post()).status).toBe(204);
        expect(
            (await post().set('Authorization', 'Bearer xxx').send(HONEST))
                .status,
        ).toBe(204);
        expect((await post().type('text/plain').send('{"front":')).status).toBe(
            204,
        );
    });

    it('слишком большой text/plain и чужая кодировка — 204, не 500', async () => {
        const huge = await post()
            .type('text/plain')
            .send('x'.repeat(20 * 1024));
        expect(huge.status).toBe(204);
        const charset = await post()
            .set('Content-Type', 'text/plain; charset=nope')
            .send('{}');
        expect(charset.status).toBe(204);
        expect(received()).toEqual([undefined, undefined]);
    });

    it('битый application/json — 400 общего разбора тела, не 5xx', async () => {
        const response = await post()
            .type('application/json')
            .send('{"front":');
        expect(response.status).toBe(400);
    });

    it('в Swagger тело описано моделью, хотя пайп его не проверяет', () => {
        const document = SwaggerModule.createDocument(
            app,
            new DocumentBuilder().build(),
        );
        const operation = document.paths[PATH]?.post;
        expect(operation?.requestBody).toMatchObject({
            content: {
                'application/json': {
                    schema: { $ref: '#/components/schemas/FirstLoadReportDto' },
                },
            },
        });
        expect(Object.keys(operation?.responses ?? {})).toEqual(['204']);
    });
});
