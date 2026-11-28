import {
    addCompletionsUsage,
    mergeAnalysisUsage,
} from '../conversation-usage.util';
import { completion } from './conversation-analysis.fixture';

const BASE = {
    tokens: 1000,
    promptTokens: 800,
    completionTokens: 200,
    calls: 5,
    callsWithUsage: 5,
    model: 'base-model',
    provider: 'vibecode',
    byProvider: [{ provider: 'vibecode', tokens: 1000, calls: 5 }],
};

describe('mergeAnalysisUsage', () => {
    it('токены, вызовы и поставщики складываются', () => {
        const merged = mergeAnalysisUsage(BASE, {
            tokens: 300,
            promptTokens: 250,
            completionTokens: 50,
            calls: 2,
            callsWithUsage: 1,
            model: 'other-model',
            provider: 'openai-compatible',
            byProvider: [
                { provider: 'vibecode', tokens: 100, calls: 1 },
                { provider: 'openai-compatible', tokens: 200, calls: 1 },
            ],
        });

        expect(merged).toEqual({
            tokens: 1300,
            promptTokens: 1050,
            completionTokens: 250,
            calls: 7,
            callsWithUsage: 6,
            model: 'base-model',
            provider: 'vibecode',
            byProvider: [
                { provider: 'vibecode', tokens: 1100, calls: 6 },
                { provider: 'openai-compatible', tokens: 200, calls: 1 },
            ],
        });
    });

    it('разбивки токенов нет в одной из частей — берётся известная', () => {
        const merged = mergeAnalysisUsage(
            { ...BASE, promptTokens: null, completionTokens: null },
            { ...BASE, byProvider: undefined, provider: undefined },
        );

        expect(merged.promptTokens).toBe(800);
        expect(merged.completionTokens).toBe(200);
        expect(merged.model).toBe('base-model');
    });

    it('ни у кого нет поставщиков — полей поставщика в сумме нет', () => {
        const bare = {
            tokens: 1,
            promptTokens: null,
            completionTokens: null,
            calls: 1,
            callsWithUsage: 0,
            model: null,
        };
        const merged = mergeAnalysisUsage(bare, bare);

        expect(merged).toEqual({ ...bare, tokens: 2, calls: 2 });
        expect('byProvider' in merged).toBe(false);
        expect('provider' in merged).toBe(false);
    });
});

describe('addCompletionsUsage', () => {
    it('ответов модели нет — расход без изменений (тот же объект)', () => {
        expect(addCompletionsUsage(BASE, [])).toBe(BASE);
        expect(addCompletionsUsage(undefined, [])).toBeUndefined();
    });

    it('расхода разбора нет — расход одних проверок', () => {
        const usage = addCompletionsUsage(undefined, [completion(100)]);

        expect(usage).toMatchObject({
            tokens: 100,
            calls: 1,
            model: 'test-model',
        });
    });

    it('расход проверок прибавляется к расходу разбора вместе с поставщиком', () => {
        const usage = addCompletionsUsage(BASE, [
            completion(100),
            completion(40),
        ]);

        expect(usage).toMatchObject({
            tokens: 1140,
            calls: 7,
            byProvider: [{ provider: 'vibecode', tokens: 1140, calls: 7 }],
        });
    });
});
