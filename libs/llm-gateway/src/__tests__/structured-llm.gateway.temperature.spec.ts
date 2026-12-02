import { Logger } from '@nestjs/common';
import type {
    VibeCodeClient,
    VibecodeStructuredCompletionWithUsage,
} from '@lib/vibecode';
import { VibecodeStructuredAdapter } from '../adapters/vibecode-structured.adapter';
import { LlmGatewaySettingsService } from '../llm-gateway-settings.service';
import { LlmProviderOrderResolver } from '../llm-provider-order.resolver';
import { StructuredLlmGateway } from '../structured-llm.gateway';
import type {
    LlmProviderCode,
    LlmSendGuard,
    StructuredLlmRequest,
    StructuredLlmResponse,
} from '../structured-llm.types';

const DOMAIN = 'test.bitrix24.ru';
/** Домен-заглушка ручек админки: строки настроек AI у него нет. */
const ADMIN_STUB_DOMAIN = 'admin.april-app.ru';

const REQUEST: StructuredLlmRequest = {
    domain: DOMAIN,
    systemPrompt: 'система',
    userContent: 'текст',
    schemaName: 'call_focus_form',
    schema: { type: 'object' },
};

/** Адаптер, запоминающий, с каким запросом его позвали. */
const recordingAdapter = (code: LlmProviderCode) => ({
    code,
    configurationIssue: jest.fn().mockResolvedValue(null),
    complete: jest.fn(
        async (
            request: StructuredLlmRequest,
            guard?: LlmSendGuard,
        ): Promise<StructuredLlmResponse> => {
            await guard?.beforeSend();
            return {
                result: { ok: true },
                usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
                model: `${code}-model`,
                provider: code,
            };
        },
    ),
});

const fakeBreaker = () => ({
    isOpen: jest.fn().mockResolvedValue(false),
    recordSuccess: jest.fn().mockResolvedValue(undefined),
    recordFailure: jest.fn().mockResolvedValue(undefined),
    tryStartProbe: jest.fn().mockResolvedValue(true),
    endProbe: jest.fn().mockResolvedValue(undefined),
    claimPausedAlert: jest.fn().mockResolvedValue(true),
});

/** Настоящий резолвер над записью настроек портала (null — строки нет). */
const realResolver = (
    byDomain: Record<string, Record<string, unknown> | null>,
) => {
    const portalAiSettings = {
        getByDomain: jest.fn((domain: string) =>
            Promise.resolve(byDomain[domain] ?? null),
        ),
    };
    const resolver = new LlmProviderOrderResolver(
        { get: () => undefined } as never,
        portalAiSettings as never,
    );
    return { resolver, portalAiSettings };
};

/** Шлюз с адаптером VibeCode, который пишет запросы, и заданным резолвером. */
const makeGateway = (
    resolver: Pick<LlmProviderOrderResolver, 'orderFor' | 'temperatureFor'>,
) => {
    const vibecode = recordingAdapter('vibecode');
    const openai = recordingAdapter('openai-compatible');
    const gateway = new StructuredLlmGateway(
        resolver as never,
        fakeBreaker() as never,
        vibecode as never,
        openai as never,
        recordingAdapter('ai-rag') as never,
    );
    /** Запрос, с которым шлюз позвал VibeCode. */
    const sentRequest = (index = 0): StructuredLlmRequest =>
        vibecode.complete.mock.calls[index][0];
    return { gateway, vibecode, sentRequest };
};

/** Резолвер-заглушка: порядок только VibeCode, температура портала задана. */
const fakeResolver = (portalTemperature: number | null) => ({
    orderFor: jest.fn().mockResolvedValue(['vibecode']),
    temperatureFor: jest.fn().mockResolvedValue(portalTemperature),
});

describe('StructuredLlmGateway — температура запроса и портала', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('своя температура запроса важнее портала: настройка портала даже не читается', async () => {
        const resolver = fakeResolver(0.9);
        const { gateway, sentRequest } = makeGateway(resolver);

        await gateway.complete({ ...REQUEST, temperature: 0.1 });

        expect(sentRequest().temperature).toBe(0.1);
        expect(resolver.temperatureFor).not.toHaveBeenCalled();
    });

    it('своей нет — температура портала; ноль портала — тоже значение', async () => {
        const warm = makeGateway(fakeResolver(0.3));
        await warm.gateway.complete(REQUEST);
        expect(warm.sentRequest()).toEqual({ ...REQUEST, temperature: 0.3 });

        const cold = makeGateway(fakeResolver(0));
        await cold.gateway.complete(REQUEST);
        expect(cold.sentRequest().temperature).toBe(0);
    });

    it('своя не число — как не задана: действует портал', async () => {
        const { gateway, sentRequest } = makeGateway(fakeResolver(0.3));

        await gateway.complete({ ...REQUEST, temperature: NaN });

        expect(sentRequest().temperature).toBe(0.3);
    });

    it('у портала не задана — адаптер получает тот же запрос, без поля temperature', async () => {
        const { gateway, sentRequest } = makeGateway(fakeResolver(null));

        await gateway.complete(REQUEST);

        expect(sentRequest()).toBe(REQUEST);
        expect('temperature' in sentRequest()).toBe(false);
    });

    it('домен-заглушка админки и пустой домен — без температуры портала', async () => {
        const { resolver, portalAiSettings } = realResolver({
            [DOMAIN]: { llmTemperature: 0.5 },
        });
        const { gateway, sentRequest } = makeGateway(resolver);

        await gateway.complete({
            ...REQUEST,
            domain: ADMIN_STUB_DOMAIN,
            providers: ['vibecode'],
        });
        await gateway.complete({
            ...REQUEST,
            domain: '',
            providers: ['vibecode'],
        });

        expect('temperature' in sentRequest(0)).toBe(false);
        expect('temperature' in sentRequest(1)).toBe(false);
        // Пустой домен настройки не читает вовсе.
        expect(portalAiSettings.getByDomain.mock.calls).toEqual([
            [ADMIN_STUB_DOMAIN],
        ]);
    });

    it('порядок и температура портала — одним чтением настроек на домен: подряд и параллельно', async () => {
        const { resolver, portalAiSettings } = realResolver({
            [DOMAIN]: { llmProviderOrder: ['vibecode'], llmTemperature: 0.2 },
        });
        const { gateway, sentRequest } = makeGateway(resolver);

        // Холодный кэш: два вызова разом — одно чтение на двоих.
        await Promise.all([
            gateway.complete(REQUEST),
            gateway.complete(REQUEST),
        ]);
        await gateway.complete(REQUEST);

        for (const index of [0, 1, 2]) {
            expect(sentRequest(index).temperature).toBe(0.2);
        }
        expect(portalAiSettings.getByDomain).toHaveBeenCalledTimes(1);
    });
});

describe('StructuredLlmGateway — отказ поставщика принять температуру', () => {
    let error: jest.SpyInstance;
    let log: jest.SpyInstance;
    let warn: jest.SpyInstance;

    beforeEach(() => {
        error = jest
            .spyOn(Logger.prototype, 'error')
            .mockImplementation(() => undefined);
        log = jest
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined);
        warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('400 про temperature: ответ без неё, предохранитель считает удачу, сбоя и тревоги нет', async () => {
        const answer: VibecodeStructuredCompletionWithUsage = {
            result: { ok: true },
            usage: { promptTokens: 5, completionTokens: 2, totalTokens: 7 },
            model: 'bitrix/bitrixgpt-5.5',
        };
        const client = {
            structuredCompletionWithUsage: jest
                .fn<
                    Promise<VibecodeStructuredCompletionWithUsage>,
                    Parameters<VibeCodeClient['structuredCompletionWithUsage']>
                >()
                .mockRejectedValueOnce(
                    new Error(
                        'Vibecode call_focus_form failed [400]: Unsupported parameter: temperature',
                    ),
                )
                .mockResolvedValue(answer),
        };
        const vibecode = new VibecodeStructuredAdapter(
            client as never,
            { resolve: jest.fn().mockResolvedValue('vibe-key') } as never,
            new LlmGatewaySettingsService({ get: () => undefined } as never),
        );
        const breaker = fakeBreaker();
        const openai = recordingAdapter('openai-compatible');
        const gateway = new StructuredLlmGateway(
            fakeResolver(0.2) as never,
            breaker as never,
            vibecode,
            openai as never,
            recordingAdapter('ai-rag') as never,
        );

        const response = await gateway.complete(REQUEST);

        expect(response).toMatchObject({
            provider: 'vibecode',
            result: { ok: true },
        });
        expect('temperature' in response).toBe(false);
        expect(client.structuredCompletionWithUsage).toHaveBeenCalledTimes(2);
        expect(breaker.recordFailure).not.toHaveBeenCalled();
        expect(breaker.recordSuccess).toHaveBeenCalledTimes(1);
        // К запасному не ушли, тревоги «ПОПЫТКИ ИСЧЕРПАНЫ» нет.
        expect(openai.complete).not.toHaveBeenCalled();
        expect(error).not.toHaveBeenCalled();
        // Одно предупреждение об отказе; строка вызова — без температуры.
        expect(warn).toHaveBeenCalledTimes(1);
        expect(log).toHaveBeenCalledTimes(1);
        const [line] = log.mock.calls[0] as [string];
        expect(line).toContain('LLM vibecode call_focus_form');
        expect(line).not.toContain('температура');
    });
});

/** Шлюз только с VibeCode на настоящем адаптере; клиент задаёт тест. */
const vibecodeOnlyGateway = (
    portalTemperature: number | null,
    client: { structuredCompletionWithUsage: jest.Mock },
) => {
    const breaker = fakeBreaker();
    const gateway = new StructuredLlmGateway(
        fakeResolver(portalTemperature) as never,
        breaker as never,
        new VibecodeStructuredAdapter(
            client as never,
            { resolve: jest.fn().mockResolvedValue('vibe-key') } as never,
            new LlmGatewaySettingsService({ get: () => undefined } as never),
        ),
        recordingAdapter('openai-compatible') as never,
        recordingAdapter('ai-rag') as never,
    );
    return { gateway, breaker };
};

/** Строка сбоя вызова и её замер из предупреждений шлюза. */
const failureLog = (
    warn: jest.SpyInstance,
): { line: string; meta: Record<string, unknown> } => {
    const call = (warn.mock.calls as [string, { llm?: object }?][]).find(
        ([line]) => line.startsWith('Провайдер LLM vibecode не ответил'),
    );
    if (!call) throw new Error('строки сбоя нет');
    return {
        line: call[0],
        meta: (call[1]?.llm ?? {}) as Record<string, unknown>,
    };
};

describe('StructuredLlmGateway — температура в журнале сбоя', () => {
    let warn: jest.SpyInstance;
    const busy = () => new Error('Vibecode call_focus_form failed [503]: busy');
    /** Без тревоги «ПОПЫТКИ ИСЧЕРПАНЫ»: проверяется только строка сбоя. */
    const request = { ...REQUEST, deferExhaustedAlert: true };

    beforeEach(() => {
        // Часы стоят: «через 0 мс», без «ждал слота» — строку можно сверить целиком.
        jest.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
        jest.spyOn(Logger.prototype, 'error').mockImplementation(
            () => undefined,
        );
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('запрос с температурой сорвался (503) — строка и замер её показывают, сбой обычный', async () => {
        const client = {
            structuredCompletionWithUsage: jest.fn().mockRejectedValue(busy()),
        };
        const { gateway, breaker } = vibecodeOnlyGateway(0.2, client);

        await expect(gateway.complete(request)).rejects.toThrow(
            'LLM недоступна',
        );

        const { line, meta } = failureLog(warn);
        expect(line).toContain(', температура 0.2: ');
        expect(meta).toMatchObject({ ok: false, temperature: 0.2 });
        expect('temperatureRefused' in meta).toBe(false);
        expect(client.structuredCompletionWithUsage).toHaveBeenCalledTimes(1);
        expect(breaker.recordFailure).toHaveBeenCalledTimes(1);
    });

    it('отказ, и повтор без неё сорвался — строка с пометкой «отвергнута», отказ не запомнен', async () => {
        const client = {
            structuredCompletionWithUsage: jest
                .fn()
                .mockRejectedValueOnce(
                    new Error(
                        'Vibecode call_focus_form failed [400]: Unsupported parameter: temperature',
                    ),
                )
                .mockRejectedValueOnce(busy())
                .mockResolvedValue({
                    result: { ok: true },
                    usage: {
                        promptTokens: 1,
                        completionTokens: 1,
                        totalTokens: 2,
                    },
                    model: 'bitrix/bitrixgpt-5.5',
                }),
        };
        const { gateway } = vibecodeOnlyGateway(0.2, client);

        await expect(gateway.complete(request)).rejects.toThrow(
            'LLM недоступна',
        );

        const { line, meta } = failureLog(warn);
        expect(line).toContain(
            ', температура 0.2 отвергнута, сорвался повтор без неё: ',
        );
        expect(meta).toMatchObject({
            temperature: 0.2,
            temperatureRefused: true,
        });

        // Не запомнено: следующий вызов снова шлёт температуру.
        await expect(gateway.complete(request)).resolves.toMatchObject({
            temperature: 0.2,
        });
        const options = client.structuredCompletionWithUsage.mock.calls.map(
            (call: unknown[]) => call[5],
        );
        expect(options).toEqual([
            { temperature: 0.2 },
            undefined,
            { temperature: 0.2 },
        ]);
    });

    it('без температуры — строка сбоя побайтно прежняя, полей температуры в замере нет', async () => {
        const client = {
            structuredCompletionWithUsage: jest.fn().mockRejectedValue(busy()),
        };
        const { gateway } = vibecodeOnlyGateway(null, client);

        await expect(gateway.complete(request)).rejects.toThrow(
            'LLM недоступна',
        );

        const { line, meta } = failureLog(warn);
        expect(line).toBe(
            'Провайдер LLM vibecode не ответил на call_focus_form (test.bitrix24.ru) ' +
                'через 0 мс: HTTP 503: Vibecode call_focus_form failed [503]: busy',
        );
        expect('temperature' in meta).toBe(false);
        expect('temperatureRefused' in meta).toBe(false);
    });
});
