import { Logger } from '@nestjs/common';
import { CallTypeRegistryService } from '@lib/call-lib';
import type { PortalAnalysisRuleCode } from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';
import { CallClassifyStepService } from '../services/call-classify-step.service';
import type { CallTypePrior } from '../services/call-type-prior.util';

/**
 * Классификатор и правило портала «один холодный звонок» (cold_single,
 * 11.12.2026): типа call на портале нет — ответ модели call и ожидаемый тип
 * call по CRM считаются cold, и в запись классификатора (ais) ложится cold.
 * Без правила шаг работает как раньше.
 */

const PAYLOAD = {
    domain: 'garantservisvoronezh.bitrix24.ru',
    activityId: 101,
    dealId: 555,
};
const ON: PortalAnalysisRuleCode[] = ['cold_single'];

const priorOf = (
    callType: CallTypePrior['callType'],
    strength: CallTypePrior['strength'],
): CallTypePrior => ({
    callType,
    strength,
    reason: 'сделка на стадии «Новая»',
});

/** Шаг классификации с ответом модели `answer`. */
const makeStep = (answer: { callType: string; confidence: number }) => {
    const llm = {
        structuredCompletionWithUsage: jest.fn().mockResolvedValue({
            result: {
                interlocutorRole: 'secretary',
                reason: 'разговор о показе',
                ...answer,
            },
            usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
            model: 'bitrix/bitrixgpt-5.5',
            provider: 'vibecode',
        }),
    };
    const aiService = { create: jest.fn().mockResolvedValue({ id: '1' }) };
    const service = new CallClassifyStepService(
        llm as never,
        { resolve: jest.fn().mockResolvedValue('инструкция') } as never,
        {
            resolve: jest
                .fn()
                .mockResolvedValue(
                    new CallTypeRegistryService({} as never).builtin(),
                ),
        } as never,
        aiService as never,
    );
    /** Что легло в запись классификатора. */
    const saved = () =>
        (aiService.create.mock.calls[0] as unknown[])[0] as {
            result: string;
            user_result: Record<string, unknown>;
        };
    return { service, llm, saved };
};

const run = (
    step: ReturnType<typeof makeStep>,
    prior: CallTypePrior | null,
    rules?: PortalAnalysisRuleCode[] | null,
) =>
    step.service.run('текст', PAYLOAD as never, '42', true, null, prior, rules);

describe('CallClassifyStepService: правило «один холодный звонок»', () => {
    let log: jest.SpyInstance;
    beforeEach(() => {
        log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('модель ответила call — итог и запись классификатора cold, строка в журнал', async () => {
        const step = makeStep({ callType: 'call', confidence: 0.9 });
        const result = await run(step, null, ON);

        expect(result?.callType).toBe('cold');
        expect(result?.confidence).toBe(0.9);
        expect(step.saved().result).toBe('cold');
        expect(step.saved().user_result.callType).toBe('cold');
        expect(log).toHaveBeenCalledWith(
            expect.stringContaining('«один холодный звонок»'),
        );
    });

    it('слабый приор call и неуверенное «другое» — приор применяется как cold', async () => {
        const step = makeStep({ callType: 'other', confidence: 0.3 });
        const result = await run(step, priorOf('call', 'weak'), ON);

        expect(result).toEqual(
            expect.objectContaining({
                callType: 'cold',
                priorCallType: 'cold',
                priorApplied: true,
                originalCallType: 'other',
            }),
        );
        expect(step.saved().result).toBe('cold');
    });

    it('модель call и приор call: оба — cold, приор не «перекрывает» сам себя', async () => {
        const step = makeStep({ callType: 'call', confidence: 0.4 });
        const result = await run(step, priorOf('call', 'strong'), ON);

        expect(result?.callType).toBe('cold');
        expect(result?.priorCallType).toBe('cold');
        expect(result?.priorApplied).toBeUndefined();
        expect(result?.confidence).toBe(0.4);
    });

    it('остальные типы правило не трогает', async () => {
        for (const callType of ['cold', 'presentation', 'site_lead']) {
            const step = makeStep({ callType, confidence: 0.9 });
            const result = await run(step, null, ON);

            expect(result?.callType).toBe(callType);
            expect(step.saved().result).toBe(callType);
        }
    });

    it.each<[string, PortalAnalysisRuleCode[] | null | undefined]>([
        ['аргумент не передан', undefined],
        ['null', null],
        ['правил нет', []],
        ['другие правила', ['cold_demo', 'no_question_norm', 'client_story']],
    ])(
        'правило выключено (%s): call остаётся call — и ответ модели, и приор',
        async (_case, rules) => {
            const answered = makeStep({ callType: 'call', confidence: 0.9 });
            const plain = await run(answered, null, rules);
            expect(plain?.callType).toBe('call');
            expect(answered.saved().result).toBe('call');

            const unsure = makeStep({ callType: 'other', confidence: 0.3 });
            const byPrior = await run(unsure, priorOf('call', 'weak'), rules);
            expect(byPrior?.callType).toBe('call');
            expect(byPrior?.priorCallType).toBe('call');
            expect(log).not.toHaveBeenCalledWith(
                expect.stringContaining('«один холодный звонок»'),
            );
        },
    );
});
