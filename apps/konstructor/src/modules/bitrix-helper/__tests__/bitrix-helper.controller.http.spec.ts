import 'reflect-metadata';
import { Logger, type INestApplication } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import request from 'supertest';
import type { App } from 'supertest/types';
import { GlobalExceptionFilter, ResponseInterceptor } from '@lib/core';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import {
    APRIL_INTERNAL_API_KEY_ENV,
    APRIL_INTERNAL_GUARD_MODE_ENV,
    APRIL_INTERNAL_KEY_HEADER,
    APRIL_INTERNAL_KEY_PROTECTED,
    APRIL_INTERNAL_KEY_SECURITY,
    isInternalKeyProtected,
} from '@lib/core/internal-key';
import { BitrixHelperController } from '../controllers/bitrix-helper.controller';
import { BITRIX_HELPER_KEY_FORBIDDEN_MESSAGE } from '../guards/bitrix-helper-key.const';
import { BitrixHelperKeyGuard } from '../guards/bitrix-helper-key.guard';
import { BitrixMethodUseCase } from '../use-cases/bitrix-method.use-case';

const KEY = 'helper-http-key-0123456789';
/** Только ASCII: кириллицу в заголовке HTTP-клиент не отправит. */
const SENT_KEY = 'guessed-key-http-42';
const BODY_SECRET = 'секрет-из-bxData-http';
const PATH = '/api/helper/bitrix/method';
const BODY = {
    domain: 'gsr.bitrix24.ru',
    method: 'crm.deal.delete',
    bxData: { id: 7, note: BODY_SECRET },
};

/**
 * Ручка целиком, как в bootstrapApp: префикс api, пайп валидации, конверт
 * ответа и общий фильтр ошибок. Use-case — заглушка: при отказе он не должен
 * вызываться вовсе. Приложение собирается на каждый тест, чтобы ограничение
 * частоты журнала одного теста не глушило строки другого.
 */
describe('POST helper/bitrix/method: строгий служебный ключ', () => {
    const savedMode = process.env[APRIL_INTERNAL_GUARD_MODE_ENV];
    const savedKey = process.env[APRIL_INTERNAL_API_KEY_ENV];
    const execute = jest.fn();
    let app: INestApplication;
    let warn: jest.SpyInstance;
    let consoleLog: jest.SpyInstance;

    beforeEach(async () => {
        execute.mockReset().mockResolvedValue({ result: { ID: '7' } });
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
        consoleLog = jest.spyOn(console, 'log').mockImplementation();
        const moduleRef = await Test.createTestingModule({
            controllers: [BitrixHelperController],
            providers: [
                { provide: BitrixMethodUseCase, useValue: { execute } },
            ],
        }).compile();
        app = moduleRef.createNestApplication({ logger: false });
        app.setGlobalPrefix('api');
        app.useGlobalPipes(createGlobalValidationPipe());
        app.useGlobalInterceptors(new ResponseInterceptor());
        app.useGlobalFilters(new GlobalExceptionFilter());
        await app.init();
    });

    afterEach(async () => {
        await app.close();
        warn.mockRestore();
        consoleLog.mockRestore();
    });

    afterAll(() => {
        if (savedMode === undefined)
            delete process.env[APRIL_INTERNAL_GUARD_MODE_ENV];
        else process.env[APRIL_INTERNAL_GUARD_MODE_ENV] = savedMode;
        if (savedKey === undefined)
            delete process.env[APRIL_INTERNAL_API_KEY_ENV];
        else process.env[APRIL_INTERNAL_API_KEY_ENV] = savedKey;
    });

    const setEnv = (mode: string | undefined, key: string | undefined) => {
        if (mode === undefined)
            delete process.env[APRIL_INTERNAL_GUARD_MODE_ENV];
        else process.env[APRIL_INTERNAL_GUARD_MODE_ENV] = mode;
        if (key === undefined) delete process.env[APRIL_INTERNAL_API_KEY_ENV];
        else process.env[APRIL_INTERNAL_API_KEY_ENV] = key;
    };

    const post = (headers: Record<string, string | string[]> = {}) =>
        request(app.getHttpServer() as App)
            .post(PATH)
            .set(headers)
            .send(BODY);

    const messageOf = (response: { body: unknown }): unknown =>
        (response.body as { message?: unknown }).message;

    /** Всё, что ушло в журнал и в консоль за тест. */
    const loggedText = (): string =>
        [
            ...(warn.mock.calls as unknown[][]),
            ...(consoleLog.mock.calls as unknown[][]),
        ]
            .map(call => call.map(String).join(' '))
            .join('\n');

    it.each([['off'], ['report'], ['enforce'], [undefined]])(
        'режим %s: без ключа и с неверным ключом — 403 с одним текстом, use-case не вызван',
        async mode => {
            setEnv(mode, KEY);

            const missing = await post().expect(403);
            const invalid = await post({
                [APRIL_INTERNAL_KEY_HEADER]: SENT_KEY,
            }).expect(403);

            expect(messageOf(missing)).toBe(
                BITRIX_HELPER_KEY_FORBIDDEN_MESSAGE,
            );
            expect(invalid.body).toEqual(missing.body);
            expect(execute).not.toHaveBeenCalled();
        },
    );

    it.each([['off'], ['report']])(
        'режим %s, ключ на сервере не задан — 403 тем же текстом даже с заголовком',
        async mode => {
            setEnv(mode, undefined);

            const response = await post({
                [APRIL_INTERNAL_KEY_HEADER]: KEY,
            }).expect(403);

            expect(messageOf(response)).toBe(
                BITRIX_HELPER_KEY_FORBIDDEN_MESSAGE,
            );
            expect(execute).not.toHaveBeenCalled();
        },
    );

    it('верный ключ — 200, use-case получает тело как есть', async () => {
        setEnv('report', KEY);

        const response = await post({
            [APRIL_INTERNAL_KEY_HEADER]: KEY,
        }).expect(200);

        expect(execute).toHaveBeenCalledWith(BODY);
        expect((response.body as { data: unknown }).data).toEqual({
            result: { ID: '7' },
        });
    });

    it('имя заголовка без учёта регистра — как в HTTP', async () => {
        setEnv('enforce', KEY);
        await post({ 'X-April-Internal-Key': KEY }).expect(200);
    });

    it('заголовок дважды — склеивается в «ключ, ключ» и не проходит', async () => {
        setEnv('enforce', KEY);
        await post({ [APRIL_INTERNAL_KEY_HEADER]: [KEY, KEY] }).expect(403);
        expect(execute).not.toHaveBeenCalled();
    });

    it('проверка ключа раньше валидации: без ключа и с битым телом — 403, а не 400', async () => {
        setEnv('enforce', KEY);
        const response = await request(app.getHttpServer() as App)
            .post(PATH)
            .send({ domain: 42 })
            .expect(403);
        expect(messageOf(response)).toBe(BITRIX_HELPER_KEY_FORBIDDEN_MESSAGE);
    });

    it('отказ в журнале: причина и маршрут есть, присланного ключа, ключа сервера и тела нет', async () => {
        setEnv('report', KEY);

        await post({ [APRIL_INTERNAL_KEY_HEADER]: SENT_KEY }).expect(403);

        const text = loggedText();
        expect(text).toContain('invalid_key');
        expect(text).toContain(`POST ${PATH}`);
        expect(text).toContain('domain=gsr.bitrix24.ru');
        expect(text).not.toContain(SENT_KEY);
        expect(text).not.toContain(KEY);
        expect(text).not.toContain(BODY_SECRET);
    });

    it('guard и метки на контроллере; общего InternalKeyGuard нет — режим report его не откроет', () => {
        expect(
            Reflect.getMetadata(GUARDS_METADATA, BitrixHelperController),
        ).toEqual([BitrixHelperKeyGuard]);
        expect(
            Reflect.getMetadata(
                APRIL_INTERNAL_KEY_PROTECTED,
                BitrixHelperController,
            ),
        ).toBe(true);
        expect(
            isInternalKeyProtected(BitrixHelperController, 'callMethod'),
        ).toBe(false);
    });

    it('Swagger: схема служебного ключа и ответ 403 на ручке', () => {
        const document = SwaggerModule.createDocument(
            app,
            new DocumentBuilder().build(),
        );
        const operation = document.paths[PATH]?.post;

        expect(operation?.security).toEqual([
            { [APRIL_INTERNAL_KEY_SECURITY]: [] },
        ]);
        expect(operation?.responses).toHaveProperty('403');
    });
});
