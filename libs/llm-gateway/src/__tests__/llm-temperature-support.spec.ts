import {
    isTemperatureRefusal,
    LlmTemperatureSupport,
    temperatureAttemptOf,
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
    it('400 или 422 и слово temperature в любом регистре — отказ параметра', () => {
        expect(isTemperatureRefusal(refusal())).toBe(true);
        expect(
            isTemperatureRefusal(
                new Error(
                    'LLM (env, gpt) x failed [400]: Temperature must be 1',
                ),
            ),
        ).toBe(true);
        expect(
            isTemperatureRefusal(
                new Error('Vibecode x failed [422]: bad TEMPERATURE value'),
            ),
        ).toBe(true);
        expect(isTemperatureRefusal('HTTP 400: temperature')).toBe(true);
    });

    it('400/422 не про temperature, 5xx и таймаут с temperature, не-ошибка — не отказ параметра', () => {
        expect(
            isTemperatureRefusal(
                new Error('Vibecode x failed [400]: invalid json_schema'),
            ),
        ).toBe(false);
        expect(
            isTemperatureRefusal(
                new Error('Vibecode x failed [422]: field required'),
            ),
        ).toBe(false);
        expect(
            isTemperatureRefusal(
                new Error('Vibecode x failed [500]: temperature sensor'),
            ),
        ).toBe(false);
        expect(
            isTemperatureRefusal(
                new Error('Vibecode x failed [503]: temperature overloaded'),
            ),
        ).toBe(false);
        expect(
            isTemperatureRefusal(
                new Error('Vibecode temperature_check timeout after 180000 ms'),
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

    it('400 про temperature — один повтор без неё, одно предупреждение; удался — значение запомнено', async () => {
        const { support, logger } = makeSupport();
        const send = echo();
        send.mockRejectedValueOnce(refusal());

        const sent = await support.send(VIBECODE, 0.2, send);

        expect(send.mock.calls).toEqual([[0.2], [undefined]]);
        expect(sent).toEqual({ value: { sentWith: undefined } });
        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(logger.warn).toHaveBeenCalledWith(
            expect.stringContaining(
                'LLM vibecode (bitrix/bitrixgpt-5.5) отказал temperature=0.2',
            ),
        );
        expect(support.accepts(VIBECODE, 0.2)).toBe(false);

        // Дальше — сразу без температуры: один вызов, без отказа и предупреждения.
        const next = echo();
        await expect(support.send(VIBECODE, 0.2, next)).resolves.toEqual({
            value: { sentWith: undefined },
        });
        expect(next.mock.calls).toEqual([[undefined]]);
        expect(logger.warn).toHaveBeenCalledTimes(1);
    });

    it('422 про temperature — тот же откат', async () => {
        const { support } = makeSupport();
        const send = echo();
        send.mockRejectedValueOnce(
            new Error(
                'LLM (env, qwen) x failed [422]: temperature: extra field',
            ),
        );

        await expect(support.send(VIBECODE, 0.2, send)).resolves.toEqual({
            value: { sentWith: undefined },
        });
        expect(send.mock.calls).toEqual([[0.2], [undefined]]);
        expect(support.accepts(VIBECODE, 0.2)).toBe(false);
    });

    it('отказ на одно значение не мешает другому: после отказа на 0 значение 0.2 уходит', async () => {
        const { support } = makeSupport();
        const refused = echo();
        refused.mockRejectedValueOnce(refusal());
        await support.send(VIBECODE, 0, refused);
        expect(support.accepts(VIBECODE, 0)).toBe(false);
        expect(support.accepts(VIBECODE, 0.2)).toBe(true);

        const other = echo();
        await expect(support.send(VIBECODE, 0.2, other)).resolves.toEqual({
            value: { sentWith: 0.2 },
            temperature: 0.2,
        });
        expect(other.mock.calls).toEqual([[0.2]]);
    });

    it('память — по поставщику и модели: другая модель и другой поставщик то же значение получают', async () => {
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

    it('другой 400 — ошибка наружу как есть, без повтора и без памяти; помечена температурой', async () => {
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
        expect(support.accepts(VIBECODE, 0.2)).toBe(true);
        expect(temperatureAttemptOf(schemaError)).toEqual({
            temperature: 0.2,
            refused: false,
        });
    });

    it('повтор без температуры тоже сорвался — наружу его ошибка, отказ НЕ запомнен, ошибка помечена', async () => {
        const { support, logger } = makeSupport();
        const timeout = new Error('Vibecode x timeout after 180000 ms');
        const send = jest
            .fn<Promise<unknown>, [number | undefined]>()
            .mockRejectedValueOnce(refusal())
            .mockRejectedValueOnce(timeout);

        await expect(support.send(VIBECODE, 0.2, send)).rejects.toBe(timeout);
        expect(send.mock.calls).toEqual([[0.2], [undefined]]);
        expect(support.accepts(VIBECODE, 0.2)).toBe(true);
        expect(temperatureAttemptOf(timeout)).toEqual({
            temperature: 0.2,
            refused: true,
        });
        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(logger.warn).toHaveBeenCalledWith(
            expect.stringContaining('отказ не запомнен'),
        );
    });

    it('повтор сорвался — следующий вызов снова шлёт температуру', async () => {
        const { support } = makeSupport();
        const failing = jest
            .fn<Promise<unknown>, [number | undefined]>()
            .mockRejectedValueOnce(refusal())
            .mockRejectedValueOnce(new Error('Vibecode x failed [503]: busy'));
        await expect(support.send(VIBECODE, 0.2, failing)).rejects.toThrow(
            '[503]',
        );

        const next = echo();
        await expect(support.send(VIBECODE, 0.2, next)).resolves.toEqual({
            value: { sentWith: 0.2 },
            temperature: 0.2,
        });
        expect(next.mock.calls).toEqual([[0.2]]);
    });

    it('без температуры и при удаче ошибки не помечаются', async () => {
        const { support } = makeSupport();
        const plainError = new Error('Vibecode x failed [500]: boom');
        const send = jest
            .fn<Promise<unknown>, [number | undefined]>()
            .mockRejectedValueOnce(plainError);

        await expect(support.send(VIBECODE, undefined, send)).rejects.toBe(
            plainError,
        );
        expect(temperatureAttemptOf(plainError)).toBeNull();
        expect(temperatureAttemptOf('строка')).toBeNull();
    });
});
