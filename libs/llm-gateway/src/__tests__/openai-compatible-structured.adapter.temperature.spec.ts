import { Logger } from '@nestjs/common';
import {
    OpenAiCompatibleStructuredAdapter,
    buildChatCompletionBody,
} from '../adapters/openai-compatible-structured.adapter';
import type { LlmEndpoint } from '../llm-endpoint-resolver.service';
import { LlmGatewaySettingsService } from '../llm-gateway-settings.service';
import type { StructuredLlmRequest } from '../structured-llm.types';

const ENDPOINT: LlmEndpoint = {
    baseUrl: 'https://llm.example/v1',
    apiKey: 'secret',
    model: 'Qwen/Qwen3-235B',
    source: 'env',
};

const REQUEST: StructuredLlmRequest = {
    domain: 'test.bitrix24.ru',
    systemPrompt: 'система',
    userContent: 'текст',
    schemaName: 'call_focus_form',
    schema: { type: 'object', properties: { score: { type: 'number' } } },
};

/** Тело запроса до температуры — ровно в таком виде оно уходило всегда. */
const LEGACY_BODY = {
    model: ENDPOINT.model,
    messages: [
        { role: 'system', content: 'система' },
        { role: 'user', content: 'текст' },
    ],
    response_format: {
        type: 'json_schema',
        json_schema: {
            name: 'call_focus_form',
            strict: true,
            schema: REQUEST.schema,
        },
    },
};

const okResponse = () =>
    new Response(
        JSON.stringify({
            choices: [{ message: { content: '{"score": 7}' } }],
            model: 'qwen-actual',
        }),
        { status: 200 },
    );

/** Так отвечают модели, не принимающие параметр. */
const refusalResponse = () =>
    new Response(
        '{"error":{"message":"Unsupported parameter: \'temperature\' is not supported with this model."}}',
        { status: 400 },
    );

const makeAdapter = (endpoint: LlmEndpoint = ENDPOINT) =>
    new OpenAiCompatibleStructuredAdapter(
        new LlmGatewaySettingsService({ get: () => undefined } as never),
        { resolve: jest.fn().mockResolvedValue(endpoint) } as never,
        {
            fetch: (url: string, init?: RequestInit) => fetch(url, init),
        } as never,
    );

/** Тела запросов строками — как они ушли по сети. */
const sentBodies = (fetchMock: jest.Mock): string[] =>
    (fetchMock.mock.calls as [string, RequestInit][]).map(
        ([, init]) => init.body as string,
    );

describe('buildChatCompletionBody — температура', () => {
    it('без температуры тело байт в байт прежнее', () => {
        expect(
            JSON.stringify(
                buildChatCompletionBody(ENDPOINT.model, REQUEST, 'json_schema'),
            ),
        ).toBe(JSON.stringify(LEGACY_BODY));
    });

    it('с температурой — поле temperature в конце тела, ноль тоже', () => {
        expect(
            JSON.stringify(
                buildChatCompletionBody(
                    ENDPOINT.model,
                    { ...REQUEST, temperature: 0.4 },
                    'json_schema',
                ),
            ),
        ).toBe(JSON.stringify({ ...LEGACY_BODY, temperature: 0.4 }));
        expect(
            buildChatCompletionBody(
                ENDPOINT.model,
                { ...REQUEST, temperature: 0 },
                'json_object',
            ),
        ).toMatchObject({ temperature: 0 });
    });

    it('не конечное число — поля нет', () => {
        for (const temperature of [NaN, Infinity]) {
            expect(
                JSON.stringify(
                    buildChatCompletionBody(
                        ENDPOINT.model,
                        { ...REQUEST, temperature },
                        'json_schema',
                    ),
                ),
            ).toBe(JSON.stringify(LEGACY_BODY));
        }
    });
});

describe('OpenAiCompatibleStructuredAdapter — температура', () => {
    let fetchMock: jest.Mock;
    let warn: jest.SpyInstance;

    beforeEach(() => {
        fetchMock = jest.fn();
        global.fetch = fetchMock as unknown as typeof fetch;
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('запрос без температуры — тело прежнее, в ответе температуры нет', async () => {
        fetchMock.mockResolvedValueOnce(okResponse());

        const response = await makeAdapter().complete(REQUEST);

        expect(sentBodies(fetchMock)).toEqual([JSON.stringify(LEGACY_BODY)]);
        expect('temperature' in response).toBe(false);
    });

    it('температура уходит в теле и возвращается в ответе', async () => {
        fetchMock.mockResolvedValueOnce(okResponse());

        const response = await makeAdapter().complete({
            ...REQUEST,
            temperature: 0.2,
        });

        expect(sentBodies(fetchMock)).toEqual([
            JSON.stringify({ ...LEGACY_BODY, temperature: 0.2 }),
        ]);
        expect(response).toMatchObject({
            temperature: 0.2,
            provider: 'openai-compatible',
        });
    });

    it('400 про temperature — повтор без неё, ответ без температуры; дальше endpoint её не получает', async () => {
        fetchMock
            .mockResolvedValueOnce(refusalResponse())
            .mockResolvedValueOnce(okResponse())
            .mockResolvedValueOnce(okResponse());
        const adapter = makeAdapter();
        const guard = { beforeSend: jest.fn().mockResolvedValue(undefined) };

        const response = await adapter.complete(
            { ...REQUEST, temperature: 0.2 },
            guard,
        );

        expect(sentBodies(fetchMock)).toEqual([
            JSON.stringify({ ...LEGACY_BODY, temperature: 0.2 }),
            JSON.stringify(LEGACY_BODY),
        ]);
        expect(response).toMatchObject({ result: { score: 7 } });
        expect('temperature' in response).toBe(false);
        // Проверка шлюза (пауза, замок пробы) — одна на оба запроса.
        expect(guard.beforeSend).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledTimes(1);

        await adapter.complete({ ...REQUEST, temperature: 0.2 });
        expect(sentBodies(fetchMock)[2]).toBe(JSON.stringify(LEGACY_BODY));
        expect(warn).toHaveBeenCalledTimes(1);
    });

    it('другой endpoint с той же моделью температуру получает', async () => {
        fetchMock
            .mockResolvedValueOnce(refusalResponse())
            .mockResolvedValueOnce(okResponse());
        const adapter = makeAdapter();
        await adapter.complete({ ...REQUEST, temperature: 0.2 });

        const other = new OpenAiCompatibleStructuredAdapter(
            new LlmGatewaySettingsService({ get: () => undefined } as never),
            {
                resolve: jest.fn().mockResolvedValueOnce({
                    ...ENDPOINT,
                    baseUrl: 'https://other.example/v1',
                }),
            } as never,
            {
                fetch: (url: string, init?: RequestInit) => fetch(url, init),
            } as never,
        );
        fetchMock.mockResolvedValueOnce(okResponse());
        await expect(
            other.complete({ ...REQUEST, temperature: 0.2 }),
        ).resolves.toMatchObject({ temperature: 0.2 });
    });

    it('другой 400 — ошибка с кодом, без повтора', async () => {
        fetchMock.mockResolvedValueOnce(
            new Response('invalid json_schema', { status: 400 }),
        );

        await expect(
            makeAdapter().complete({ ...REQUEST, temperature: 0.2 }),
        ).rejects.toThrow('failed [400]: invalid json_schema');
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(warn).not.toHaveBeenCalled();
    });
});
