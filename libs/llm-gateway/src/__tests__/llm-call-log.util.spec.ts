import {
    describeLlmCallFailure,
    describeLlmCallSuccess,
    llmCallMeta,
} from '../llm-call-log.util';
import type { StructuredLlmResponse } from '../structured-llm.types';

/** Системный промпт 7 знаков + контент 12 знаков = вход 19 знаков. */
const REQUEST = {
    domain: 'test.bitrix24.ru',
    systemPrompt: 'система',
    userContent: 'текст звонка',
    schemaName: 'call_focus_form',
};

type LoggedAnswer = Pick<
    StructuredLlmResponse,
    'usage' | 'queueMs' | 'temperature'
>;

const answer = (over: Partial<LoggedAnswer> = {}): LoggedAnswer => ({
    usage: { promptTokens: 5120, completionTokens: 860, totalTokens: 5980 },
    ...over,
});

/** Строка удачного вызова VibeCode для тестового запроса. */
function successLine(response: LoggedAnswer, elapsedMs: number): string {
    return describeLlmCallSuccess(REQUEST, 'vibecode', response, elapsedMs);
}

describe('llm-call-log.util — строки журнала вызова модели', () => {
    it('удачный вызов: провайдер, схема, домен, мс ответа, вход в знаках и токены', () => {
        expect(successLine(answer(), 41_280)).toBe(
            'LLM vibecode call_focus_form (test.bitrix24.ru): ответ за 41280 мс, ' +
                'вход 19 знаков, токены промпта 5120, ответа 860',
        );
    });

    it('провайдер не вернул токены — «нет», а не ноль', () => {
        const usage = {
            promptTokens: null,
            completionTokens: null,
            totalTokens: null,
        };

        expect(successLine(answer({ usage }), 900)).toContain(
            'токены промпта нет, ответа нет',
        );
    });

    it('адаптер ждал слота — ожидание отдельно, время ответа без него', () => {
        expect(successLine(answer({ queueMs: 12_000 }), 53_280)).toContain(
            'ответ за 41280 мс, ждал слота 12000 мс, вход 19 знаков',
        );
    });

    it('слота не ждал (0 или поле не задано) — про ожидание ни слова', () => {
        expect(successLine(answer({ queueMs: 0 }), 1_000)).not.toContain(
            'ждал слота',
        );
        expect(successLine(answer(), 1_000)).not.toContain('ждал слота');
    });

    it('температура ушла с запросом — дописана в конец строки, ноль тоже', () => {
        const base =
            'LLM vibecode call_focus_form (test.bitrix24.ru): ответ за 41280 мс, ' +
            'вход 19 знаков, токены промпта 5120, ответа 860';

        expect(successLine(answer({ temperature: 0.2 }), 41_280)).toBe(
            `${base}, температура 0.2`,
        );
        expect(successLine(answer({ temperature: 0 }), 41_280)).toBe(
            `${base}, температура 0`,
        );
    });

    it('температуры нет (не задана или не число) — строка прежняя, без слова «температура»', () => {
        const base =
            'LLM vibecode call_focus_form (test.bitrix24.ru): ответ за 41280 мс, ' +
            'вход 19 знаков, токены промпта 5120, ответа 860';

        expect(successLine(answer(), 41_280)).toBe(base);
        expect(successLine(answer({ temperature: NaN }), 41_280)).toBe(base);
    });

    it('миллисекунды целые и не отрицательные: дробный замер, сдвиг часов', () => {
        expect(successLine(answer(), 1_234.6)).toContain('ответ за 1235 мс');
        expect(successLine(answer(), -5)).toContain('ответ за 0 мс');
    });

    it('сбой: прежнее предупреждение шлюза плюс «через N мс»', () => {
        const line = describeLlmCallFailure(
            REQUEST,
            'vibecode',
            'Vibecode call_focus_form timeout after 180000 ms',
            180_012,
        );

        expect(line).toBe(
            'Провайдер LLM vibecode не ответил на call_focus_form (test.bitrix24.ru) ' +
                'через 180012 мс: Vibecode call_focus_form timeout after 180000 ms',
        );
    });

    it('сбой после ожидания слота: «через» — только молчание поставщика, ожидание в скобках', () => {
        const line = describeLlmCallFailure(
            REQUEST,
            'vibecode',
            'Vibecode call_focus_form timeout after 180000 ms',
            210_012,
            30_000,
        );

        expect(line).toBe(
            'Провайдер LLM vibecode не ответил на call_focus_form (test.bitrix24.ru) ' +
                'через 180012 мс (ждал слота 30000 мс): Vibecode call_focus_form timeout after 180000 ms',
        );
    });

    it('сбой запроса с температурой — она перед текстом ошибки; повтор после отказа — с пометкой', () => {
        const head =
            'Провайдер LLM vibecode не ответил на call_focus_form (test.bitrix24.ru) ' +
            'через 180012 мс (ждал слота 30000 мс)';
        const error = 'Vibecode call_focus_form failed [503]: busy';

        expect(
            describeLlmCallFailure(
                REQUEST,
                'vibecode',
                error,
                210_012,
                30_000,
                {
                    temperature: 0.2,
                    refused: false,
                },
            ),
        ).toBe(`${head}, температура 0.2: ${error}`);
        expect(
            describeLlmCallFailure(
                REQUEST,
                'vibecode',
                error,
                210_012,
                30_000,
                {
                    temperature: 0,
                    refused: true,
                },
            ),
        ).toBe(
            `${head}, температура 0 отвергнута, сорвался повтор без неё: ${error}`,
        );
    });

    it('сбой без температуры (не передана или null) — строка побайтно прежняя', () => {
        const legacy =
            'Провайдер LLM vibecode не ответил на call_focus_form (test.bitrix24.ru) ' +
            'через 180012 мс: Vibecode call_focus_form timeout after 180000 ms';
        const text = 'Vibecode call_focus_form timeout after 180000 ms';

        expect(describeLlmCallFailure(REQUEST, 'vibecode', text, 180_012)).toBe(
            legacy,
        );
        expect(
            describeLlmCallFailure(
                REQUEST,
                'vibecode',
                text,
                180_012,
                undefined,
                null,
            ),
        ).toBe(legacy);
    });
});

/** 16.11.2026: замер уходит в meta журнала — считать проходы запросом. */
describe('llm-call-log.util — замер вызова в meta журнала', () => {
    it('удачный вызов: время ответа без ожидания слота, вход, токены и модель', () => {
        const meta = llmCallMeta(REQUEST, 'vibecode', 53_280, 12_000, {
            usage: {
                promptTokens: 5120,
                completionTokens: 860,
                totalTokens: 5980,
            },
            model: 'bitrix/bitrixgpt-5.5',
        });

        expect(meta).toEqual({
            llm: {
                provider: 'vibecode',
                schema: 'call_focus_form',
                domain: 'test.bitrix24.ru',
                ok: true,
                ms: 41_280,
                queueMs: 12_000,
                inputChars: 19,
                promptTokens: 5120,
                completionTokens: 860,
                model: 'bitrix/bitrixgpt-5.5',
            },
        });
    });

    it('сбой: ok=false, токенов и модели нет, время — молчание поставщика', () => {
        const { llm } = llmCallMeta(
            REQUEST,
            'openai-compatible',
            180_012,
            undefined,
            null,
        );

        expect(llm).toMatchObject({
            provider: 'openai-compatible',
            ok: false,
            ms: 180_012,
            queueMs: 0,
            promptTokens: null,
            completionTokens: null,
            model: null,
        });
    });

    it('температуры не было — полей температуры в замере нет (замер прежний)', () => {
        const usage = { promptTokens: 1, completionTokens: 1, totalTokens: 2 };
        const success = llmCallMeta(REQUEST, 'vibecode', 10, 0, {
            usage,
            model: 'm',
        }).llm;
        const failure = llmCallMeta(REQUEST, 'vibecode', 10, 0, null, null).llm;

        for (const meta of [success, failure]) {
            expect('temperature' in meta).toBe(false);
            expect('temperatureRefused' in meta).toBe(false);
        }
    });

    it('температура ушла — в замере: удача из ответа, сбой из пометки ошибки', () => {
        const usage = { promptTokens: 1, completionTokens: 1, totalTokens: 2 };

        expect(
            llmCallMeta(REQUEST, 'vibecode', 10, 0, {
                usage,
                model: 'm',
                temperature: 0,
            }).llm,
        ).toMatchObject({ ok: true, temperature: 0 });
        const failed = llmCallMeta(REQUEST, 'vibecode', 10, 0, null, {
            temperature: 0.2,
            refused: false,
        }).llm;
        expect(failed).toMatchObject({ ok: false, temperature: 0.2 });
        expect('temperatureRefused' in failed).toBe(false);
        expect(
            llmCallMeta(REQUEST, 'vibecode', 10, 0, null, {
                temperature: 0.2,
                refused: true,
            }).llm,
        ).toMatchObject({ temperature: 0.2, temperatureRefused: true });
    });
});
