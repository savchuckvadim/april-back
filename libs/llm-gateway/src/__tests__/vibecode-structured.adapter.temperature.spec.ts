import { Logger } from '@nestjs/common';
import type {
    VibeCodeClient,
    VibecodeStructuredCompletionWithUsage,
} from '@lib/vibecode';
import { VibecodeStructuredAdapter } from '../adapters/vibecode-structured.adapter';
import { LlmGatewaySettingsService } from '../llm-gateway-settings.service';
import type { StructuredLlmRequest } from '../structured-llm.types';

const DOMAIN = 'a.bitrix24.ru';

const REQUEST: StructuredLlmRequest = {
    domain: DOMAIN,
    systemPrompt: 'система',
    userContent: 'текст',
    schemaName: 'call_focus_form',
    schema: { type: 'object' },
};

const ANSWER: VibecodeStructuredCompletionWithUsage = {
    result: { score: 7 },
    usage: { promptTokens: 100, completionTokens: 20, totalTokens: 120 },
    model: 'bitrix/bitrixgpt-5.5',
};

type ClientArgs = Parameters<VibeCodeClient['structuredCompletionWithUsage']>;

/** Так клиент VibeCode сообщает, что модель параметр не принимает. */
const refusal = () =>
    new Error(
        'Vibecode call_focus_form failed [400]: {"error":"Unsupported parameter: \'temperature\'"}',
    );

const makeAdapter = () => {
    const client = {
        structuredCompletionWithUsage: jest.fn<
            Promise<VibecodeStructuredCompletionWithUsage>,
            ClientArgs
        >(() => Promise.resolve(ANSWER)),
    };
    const adapter = new VibecodeStructuredAdapter(
        client as never,
        { resolve: jest.fn().mockResolvedValue('vibe-key-a') } as never,
        new LlmGatewaySettingsService({ get: () => undefined } as never),
    );
    /** Опции клиента (6-й аргумент) по порядку вызовов. */
    const sentOptions = () =>
        client.structuredCompletionWithUsage.mock.calls.map(call => call[5]);
    return { adapter, client, sentOptions };
};

describe('VibecodeStructuredAdapter — температура', () => {
    let warn: jest.SpyInstance;

    beforeEach(() => {
        // Часы стоят: ожидание слота (queueMs) — ровно 0.
        jest.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
        warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('без температуры — клиент зовётся как раньше: без опций или с одной моделью; в ответе температуры нет', async () => {
        const { adapter, sentOptions } = makeAdapter();

        const plain = await adapter.complete(REQUEST);
        await adapter.complete({ ...REQUEST, model: 'bitrix/x' });
        await adapter.complete({ ...REQUEST, temperature: NaN });

        expect(sentOptions()).toEqual([
            undefined,
            { model: 'bitrix/x' },
            undefined,
        ]);
        expect(Object.keys(sentOptions()[1] ?? {})).toEqual(['model']);
        expect(plain).toEqual({ ...ANSWER, provider: 'vibecode', queueMs: 0 });
        expect('temperature' in plain).toBe(false);
    });

    it('температура задана — уходит в опциях клиента и возвращается в ответе', async () => {
        const { adapter, sentOptions } = makeAdapter();

        const response = await adapter.complete({
            ...REQUEST,
            temperature: 0.2,
        });
        await adapter.complete({
            ...REQUEST,
            model: 'bitrix/x',
            temperature: 0,
        });

        expect(sentOptions()).toEqual([
            { temperature: 0.2 },
            { model: 'bitrix/x', temperature: 0 },
        ]);
        expect(response).toMatchObject({
            provider: 'vibecode',
            temperature: 0.2,
        });
    });

    it('400 про temperature — повтор без неё в том же слоте, одна проверка шлюза; модель запомнена, другая модель температуру получает', async () => {
        const { adapter, client, sentOptions } = makeAdapter();
        client.structuredCompletionWithUsage.mockRejectedValueOnce(refusal());
        const guard = { beforeSend: jest.fn().mockResolvedValue(undefined) };

        const response = await adapter.complete(
            { ...REQUEST, temperature: 0.2 },
            guard,
        );

        expect(sentOptions()).toEqual([{ temperature: 0.2 }, undefined]);
        expect(response).toEqual({
            ...ANSWER,
            provider: 'vibecode',
            queueMs: 0,
        });
        expect(guard.beforeSend).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledTimes(1);

        // Модель по умолчанию запомнена: и явное её имя, и пустое — без температуры.
        await adapter.complete({ ...REQUEST, temperature: 0.2 });
        await adapter.complete({
            ...REQUEST,
            model: 'bitrix/bitrixgpt-5.5',
            temperature: 0.2,
        });
        await adapter.complete({
            ...REQUEST,
            model: 'bitrix/other',
            temperature: 0.2,
        });
        expect(sentOptions().slice(2)).toEqual([
            undefined,
            { model: 'bitrix/bitrixgpt-5.5' },
            { model: 'bitrix/other', temperature: 0.2 },
        ]);
        expect(warn).toHaveBeenCalledTimes(1);
    });

    it('другой 400 — ошибка наружу как есть, без повтора', async () => {
        const { adapter, client } = makeAdapter();
        const schemaError = new Error(
            'Vibecode call_focus_form failed [400]: invalid json_schema',
        );
        client.structuredCompletionWithUsage.mockRejectedValueOnce(schemaError);

        await expect(
            adapter.complete({ ...REQUEST, temperature: 0.2 }),
        ).rejects.toBe(schemaError);
        expect(client.structuredCompletionWithUsage).toHaveBeenCalledTimes(1);
        expect(warn).not.toHaveBeenCalled();
    });
});
