import { Logger } from '@nestjs/common';
import { runRulesStage } from './analysis-rules.stage.fixture';

/**
 * Стадия ANALYZE и правило портала «один холодный звонок» (cold_single,
 * 11.12.2026): тип call, с которым звонок дошёл до глубокого разбора
 * (классификация сделана до включения правила), считается cold — с ним
 * строится задание, сверяется уточнение синтеза и пишется разбор. Без
 * правила тип call остаётся call.
 */

const TAG = 'cold-single@1';

/** Ответ фокус-разбора: тип задания уже слит самим разбором. */
const focusAnswer = (patch: Record<string, unknown>) => ({
    score: 6,
    sections: [{ section: 'GREETING', relevance: 100, score: 8 }],
    ...patch,
});

describe('правило «один холодный звонок»: стадия глубокого разбора', () => {
    let log: jest.SpyInstance;
    beforeEach(() => {
        log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    const logged = (fragment: string): boolean =>
        log.mock.calls.some(([message]) => String(message).includes(fragment));

    it('правило включено: тип call уходит в разбор как cold, разбор записан холодным с меткой правила', async () => {
        const stage = runRulesStage(
            { callType: 'call', classifyConfidence: 0.9 },
            focusAnswer({ callType: 'cold', rulesTag: TAG }),
            ['cold_single'],
        );
        await stage.handle();
        const dto = stage.accepted();

        expect(stage.taskCallType()).toBe('cold');
        expect(dto.callType).toBe('cold');
        expect(dto.versions?.rules).toBe(TAG);
        expect(logged('вне правила')).toBe(false);
        expect(logged('блока в задании не было')).toBe(false);
    });

    it('правило включено: синтез подтвердил холодный — расхождения с классификатором нет', async () => {
        const stage = runRulesStage(
            { callType: 'call', classifyConfidence: 0.9 },
            focusAnswer({
                callType: 'cold',
                callTypeRefined: 'cold',
                rulesTag: TAG,
            }),
            ['cold_single'],
        );
        await stage.handle();

        expect(stage.accepted().callType).toBe('cold');
        expect(logged('Синтез не согласен с классификатором')).toBe(false);
        expect(logged('Тип звонка уточнён синтезом')).toBe(false);
    });

    it.each([[[]], [['cold_demo', 'no_question_norm']]])(
        'правило выключено (%j): тип call уходит в разбор как call',
        async rules => {
            const stage = runRulesStage(
                { callType: 'call', classifyConfidence: 0.9 },
                focusAnswer({ callType: 'call' }),
                rules,
            );
            await stage.handle();

            expect(stage.taskCallType()).toBe('call');
            expect(stage.accepted().callType).toBe('call');
        },
    );
});
