import 'reflect-metadata';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AI_ANALYTICS_ROUTE_PREFIX } from '../../constants/ai-analytics.const';
import { CallPageAudioService } from '../call-page-audio.service';
import { CallPageController } from '../call-page.controller';
import { CallPageUseCase } from '../call-page.use-case';

/**
 * Привязка личного ключа руководителя к странице звонка по-настоящему,
 * через HTTP: `?lead=` доходит до use-case строкой; без значения, пустой
 * или повторённый параметр — как обычная ссылка (ключа нет).
 */
describe('CallPageController: параметр lead', () => {
    let app: INestApplication;
    let server: Server;
    const page = { load: jest.fn(() => Promise.resolve({ summary: null })) };

    beforeAll(async () => {
        const moduleRef = await Test.createTestingModule({
            controllers: [CallPageController],
            providers: [
                { provide: CallPageUseCase, useValue: page },
                { provide: CallPageAudioService, useValue: {} },
            ],
        }).compile();
        app = moduleRef.createNestApplication({ logger: false });
        await app.init();
        server = app.getHttpServer() as Server;
    });

    afterAll(async () => {
        await app.close();
    });

    afterEach(() => jest.clearAllMocks());

    const url = (query: string) =>
        `/${AI_ANALYTICS_ROUTE_PREFIX}/call-page/tok${query}`;

    it('ключ передан — доходит до use-case как есть', async () => {
        await request(server).get(url('?lead=key.sig')).expect(200);
        expect(page.load).toHaveBeenCalledWith('tok', 'key.sig');
    });

    it.each([
        ['без параметра', ''],
        ['параметр без значения', '?lead'],
        ['пустое значение', '?lead='],
        ['параметр дважды', '?lead=a&lead=b'],
    ])('%s — ключа нет', async (_case, query) => {
        await request(server).get(url(query)).expect(200);
        expect(page.load).toHaveBeenCalledWith('tok', undefined);
    });
});
