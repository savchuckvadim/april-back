import { ConfigService } from '@nestjs/config';
import { finiteTemperature, temperatureField } from '../chat-temperature.util';
import {
    VIBECODE_ANALYSIS_MODEL,
    VibeCodeClient,
    vibecodeAnalysisModel,
} from '../vibecode.client';

const API_KEY = 'vibe-key';
const SCHEMA = { type: 'object', properties: { score: { type: 'number' } } };

/** Тело запроса до температуры — ровно в таком виде оно уходило всегда. */
const LEGACY_BODY = {
    model: VIBECODE_ANALYSIS_MODEL,
    messages: [
        { role: 'system', content: 'system' },
        { role: 'user', content: 'user' },
    ],
    response_format: {
        type: 'json_schema',
        json_schema: { name: 'call_focus_form', strict: true, schema: SCHEMA },
    },
};

function makeClient(): VibeCodeClient {
    return new VibeCodeClient({
        get: jest.fn().mockReturnValue(undefined),
    } as unknown as ConfigService);
}

/** Подмена fetch: ответ модели с JSON по схеме. */
function mockFetch(): jest.Mock {
    const fetchMock = jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
            Promise.resolve({
                choices: [{ message: { content: '{"score":7}' } }],
            }),
        text: () => Promise.resolve(''),
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    return fetchMock;
}

/** Тело запроса строкой — как оно ушло по сети. */
const sentBody = (fetchMock: jest.Mock): string =>
    (fetchMock.mock.calls[0] as [string, { body: string }])[1].body;

const call = (
    client: VibeCodeClient,
    options?: { model?: string; temperature?: number },
) =>
    client.structuredCompletionWithUsage(
        'system',
        'user',
        'call_focus_form',
        SCHEMA,
        API_KEY,
        options,
    );

describe('chat-temperature.util', () => {
    it('конечное число — температура (ноль тоже), прочее — не задано', () => {
        expect(finiteTemperature(0)).toBe(0);
        expect(finiteTemperature(1.5)).toBe(1.5);
        for (const value of [
            NaN,
            Infinity,
            -Infinity,
            '0.5',
            null,
            undefined,
        ]) {
            expect(finiteTemperature(value)).toBeUndefined();
        }
        expect(temperatureField(0)).toEqual({ temperature: 0 });
        expect(Object.keys(temperatureField(undefined))).toEqual([]);
        expect(Object.keys(temperatureField(NaN))).toEqual([]);
    });

    it('модель разбора: заданная без пробелов, пусто — по умолчанию', () => {
        expect(vibecodeAnalysisModel(' bitrix/x ')).toBe('bitrix/x');
        expect(vibecodeAnalysisModel('  ')).toBe(VIBECODE_ANALYSIS_MODEL);
        expect(vibecodeAnalysisModel()).toBe(VIBECODE_ANALYSIS_MODEL);
    });
});

describe('VibeCodeClient: температура в теле chat/completions', () => {
    const originalFetch = globalThis.fetch;
    afterEach(() => {
        globalThis.fetch = originalFetch;
    });

    it('без температуры тело байт в байт прежнее — и без опций, и с одной моделью', async () => {
        const plain = mockFetch();
        await call(makeClient());
        expect(sentBody(plain)).toBe(JSON.stringify(LEGACY_BODY));

        const withModel = mockFetch();
        await call(makeClient(), { model: 'bitrix/x' });
        expect(sentBody(withModel)).toBe(
            JSON.stringify({ ...LEGACY_BODY, model: 'bitrix/x' }),
        );
    });

    it('температура задана — поле temperature в конце тела, ноль тоже уходит', async () => {
        const warm = mockFetch();
        await call(makeClient(), { temperature: 0.3 });
        expect(sentBody(warm)).toBe(
            JSON.stringify({ ...LEGACY_BODY, temperature: 0.3 }),
        );

        const cold = mockFetch();
        await call(makeClient(), { temperature: 0 });
        expect(JSON.parse(sentBody(cold))).toMatchObject({ temperature: 0 });
    });

    it('не конечное число — поля нет, тело прежнее', async () => {
        for (const temperature of [NaN, Infinity]) {
            const fetchMock = mockFetch();
            await call(makeClient(), { temperature });
            expect(sentBody(fetchMock)).toBe(JSON.stringify(LEGACY_BODY));
        }
    });

    it('structuredCompletion передаёт температуру тем же путём', async () => {
        const fetchMock = mockFetch();
        await makeClient().structuredCompletion(
            'system',
            'user',
            'call_focus_form',
            SCHEMA,
            API_KEY,
            { temperature: 1 },
        );
        expect(JSON.parse(sentBody(fetchMock))).toMatchObject({
            temperature: 1,
        });
    });
});
