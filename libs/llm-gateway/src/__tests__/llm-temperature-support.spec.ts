import {
    isTemperatureRefusal,
    LlmTemperatureSupport,
    type LlmTemperatureTarget,
} from '../llm-temperature-support';

const VIBECODE: LlmTemperatureTarget = {
    provider: 'vibecode',
    model: 'bitrix/bitrixgpt-5.5',
};

/** Так отвечают модели, не принимающие параметр (текст клиента VibeCode). */
const refusal = () =>
    new Error(
        'Vibecode call_focus_form failed [400]: {"error":{"message":"Unsupported parameter: \'temperature\' is not supported with this model."}}',
    );

const makeSupport = () => {
    const logger = { warn: jest.fn() };
    return { support: new LlmTemperatureSupport(logger), logger };
};

/** Отправка, которая отдаёт температуру запроса — видно, с чем ушёл вызов. */
const echo = () =>
    jest.fn((temperature: number | undefined) =>
        Promise.resolve({ sentWith: temperature }),
    );

describe('isTemperatureRefusal', () => {
    it('400 и слово temperature в тексте — отказ параметра', () => {
        expect(isTemperatureRefusal(refusal())).toBe(true);
        expect(
            isTemperatureRefusal(
                new Error(
                    'LLM (env, gpt) x failed [400]: Temperature must be 1',
                ),
            ),
        ).toBe(true);
        expect(isTemperatureRefusal('HTTP 400: temperature')).toBe(true);
    });

    it('другой 400, другой код с temperature и не-ошибка — не отказ параметра', () => {
        expect(
            isTemperatureRefusal(
                new Error('Vibecode x failed [400]: invalid json_schema'),
            ),
        ).toBe(false);
        expect(
            isTemperatureRefusal(
                new Error('Vibecode x failed [422]: bad temperature'),
            ),
        ).toBe(false);
        expect(
            isTemperatureRefusal(
                new Error('Vibecode x failed [500]: temperature sensor'),
            ),
        ).toBe(false);
        expect(isTemperatureRefusal(undefined)).toBe(false);
    });
});

describe('LlmTemperatureSupport.send', () => {
    it('температура не задана или не конечное число — один вызов без неё', async () => {
        const { support } = makeSupport();
        for (const temperature of [undefined, NaN, Infinity]) {
            const send = echo();
            const sent = await support.send(VIBECODE, temperature, send);
            expect(send).toHaveBeenCalledTimes(1);
            expect(send).toHaveBeenCalledWith(undefined);
            expect(sent).toEqual({ value: { sentWith: undefined } });
            expect('temperature' in sent).toBe(false);
        }
    });

    it('температура задана — уходит в вызове и возвращается с ответом (ноль тоже)', async () => {
        const { support } = makeSupport();
        const send = echo();

        await expect(support.send(VIBECODE, 0, send)).resolves.toEqual({
            value: { sentWith: 0 },
            temperature: 0,
        });
        expect(send).toHaveBeenCalledTimes(1);
    });

    it('400 про temperature — один повтор без неё, одно предупреждение, поставщик с моделью запомнен', async () => {
        const { support, logger } = makeSupport();
        const send = echo();
        send.mockRejectedValueOnce(refusal());

        const sent = await support.send(VIBECODE, 0.2, send);

        expect(send.mock.calls).toEqual([[0.2], [undefined]]);
        expect(sent).toEqual({ value: { sentWith: undefined } });
        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(logger.warn).toHaveBeenCalledWith(
            expect.stringContaining(
                'LLM vibecode (bitrix/bitrixgpt-5.5) не принимает temperature=0.2',
            ),
        );
        expect(support.accepts(VIBECODE)).toBe(false);

        // Дальше — сразу без температуры: один вызов, без отказа и предупреждения.
        const next = echo();
        await expect(support.send(VIBECODE, 0.2, next)).resolves.toEqual({
            value: { sentWith: undefined },
        });
        expect(next.mock.calls).toEqual([[undefined]]);
        expect(logger.warn).toHaveBeenCalledTimes(1);
    });

    it('память — по поставщику и модели: другая модель и другой поставщик температуру получают', async () => {
        const { support } = makeSupport();
        const refused = echo();
        refused.mockRejectedValueOnce(refusal());
        await support.send(VIBECODE, 0.2, refused);

        const otherModel = echo();
        await expect(
            support.send(
                { provider: 'vibecode', model: 'bitrix/other' },
                0.2,
                otherModel,
            ),
        ).resolves.toMatchObject({ temperature: 0.2 });
        const otherProvider = echo();
        await expect(
            support.send(
                {
                    provider: 'openai-compatible',
                    model: 'bitrix/bitrixgpt-5.5',
                },
                0.2,
                otherProvider,
            ),
        ).resolves.toMatchObject({ temperature: 0.2 });
    });

    it('другой 400 — ошибка наружу как есть, без повтора и без памяти', async () => {
        const { support, logger } = makeSupport();
        const send = echo();
        const schemaError = new Error(
            'Vibecode x failed [400]: invalid json_schema',
        );
        send.mockRejectedValueOnce(schemaError);

        await expect(support.send(VIBECODE, 0.2, send)).rejects.toBe(
            schemaError,
        );
        expect(send).toHaveBeenCalledTimes(1);
        expect(logger.warn).not.toHaveBeenCalled();
        expect(support.accepts(VIBECODE)).toBe(true);
    });

    it('повтор без температуры тоже сорвался — наружу его ошибка, отказ параметра запомнен', async () => {
        const { support } = makeSupport();
        const timeout = new Error('Vibecode x timeout after 180000 ms');
        const send = jest
            .fn<Promise<unknown>, [number | undefined]>()
            .mockRejectedValueOnce(refusal())
            .mockRejectedValueOnce(timeout);

        await expect(support.send(VIBECODE, 0.2, send)).rejects.toBe(timeout);
        expect(send).toHaveBeenCalledTimes(2);
        expect(support.accepts(VIBECODE)).toBe(false);
    });
});
