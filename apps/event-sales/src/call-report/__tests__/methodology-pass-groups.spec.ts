import type { VibecodeStructuredCompletionWithUsage } from '@lib/vibecode';
import {
    buildMethodologyGroupRequests,
    mergeMethodologyGroupAnswers,
    type MethodologyPassRequest,
} from '../contracts/methodology-pass-groups.contract';
import {
    METHODOLOGY_GROUP_PARALLEL,
    methodologyCompletionsOf,
    runMethodologyGroups,
    type MethodologyGroupsDeps,
} from '../services/call-focus-methodology-groups.util';
import {
    GROUP_SPIRAL,
    groupAnswer,
    groupedMethodology,
} from './methodology-groups.fixture';

const ORDER = [
    'pres.needs',
    'pres.demo_swap',
    'pres.client_wants',
    'pres.price',
    'pres.step',
];

const requests = (): MethodologyPassRequest[] =>
    buildMethodologyGroupRequests(groupedMethodology(), 'presentation');

const item = (code: string, status = 'done') => ({
    code,
    status,
    quote: null,
    startSec: null,
    endSec: null,
});

const completion = (
    result: unknown,
    tokens: [number | null, number | null, number | null] = [100, 20, 120],
    model: string | null = 'bitrix/bitrixgpt-5.5',
): VibecodeStructuredCompletionWithUsage => ({
    result,
    usage: {
        promptTokens: tokens[0],
        completionTokens: tokens[1],
        totalTokens: tokens[2],
    },
    model,
});

/** Склейка ответов групп в один ответ прохода. */
describe('mergeMethodologyGroupAnswers', () => {
    it('пункты — в порядке конфига, спирали — из своего запроса, всё проверено — списка нет', () => {
        const [needs, demo, byDefault, spirals] = requests();

        const merged = mergeMethodologyGroupAnswers(ORDER, [
            { request: needs, result: groupAnswer(needs.schema) },
            { request: demo, result: groupAnswer(demo.schema) },
            { request: byDefault, result: groupAnswer(byDefault.schema) },
            { request: spirals, result: groupAnswer(spirals.schema) },
        ]);

        expect(merged.checkpoints.map(entry => entry.code)).toEqual(ORDER);
        expect(merged.spirals).toEqual([{ ...GROUP_SPIRAL, full: true }]);
        expect(merged.groupsUnchecked).toBeUndefined();
    });

    it('сорвавшаяся группа и мусор — в списке непроверенных, их пунктов в ответе нет', () => {
        const [needs, demo, byDefault, spirals] = requests();

        const merged = mergeMethodologyGroupAnswers(ORDER, [
            // Запрос не удался.
            { request: needs, result: null },
            // Мусор: ни одного своего пункта (чужой код отброшен).
            {
                request: demo,
                result: {
                    checkpoints: [item('pres.needs')],
                    spirals: null,
                },
            },
            { request: byDefault, result: groupAnswer(byDefault.schema) },
            // Спирали не списком.
            { request: spirals, result: { checkpoints: [], spirals: 'нет' } },
        ]);

        expect(merged.checkpoints.map(entry => entry.code)).toEqual([
            'pres.price',
        ]);
        expect(merged.spirals).toBeNull();
        expect(merged.groupsUnchecked).toEqual(['needs', 'demo', 'spirals']);
    });

    it('часть пунктов группы модель не вернула — группа проверена, пропавшие пункты просто отсутствуют', () => {
        const [needs] = requests();

        const merged = mergeMethodologyGroupAnswers(ORDER, [
            {
                request: needs,
                result: { checkpoints: [item('pres.needs')], spirals: null },
            },
        ]);

        expect(merged.checkpoints.map(entry => entry.code)).toEqual([
            'pres.needs',
        ]);
        expect(merged.groupsUnchecked).toBeUndefined();
    });
});

/** Прогон запросов групп: предел одновременности, сумма токенов, сбои. */
describe('runMethodologyGroups', () => {
    const PASS = {
        label: 'методика «Новый клиент»',
        order: ORDER,
    };

    const makeDeps = (
        answer: (request: MethodologyPassRequest) => Promise<unknown>,
    ) => {
        let inFlight = 0;
        let maxInFlight = 0;
        const deps = {
            call: jest.fn(async (request: MethodologyPassRequest) => {
                inFlight += 1;
                maxInFlight = Math.max(maxInFlight, inFlight);
                try {
                    await new Promise(resolve => setImmediate(resolve));
                    return completion(await answer(request));
                } finally {
                    inFlight -= 1;
                }
            }),
            settleFailure: jest.fn().mockResolvedValue(undefined),
            warn: jest.fn(),
        } satisfies MethodologyGroupsDeps;
        return { deps, maxInFlight: () => maxInFlight };
    };

    it('все запросы удались: не больше трёх одновременно, токены суммируются, ответы склеены', async () => {
        const list = [...requests(), { ...requests()[2], group: 'extra' }];
        const { deps, maxInFlight } = makeDeps(request =>
            Promise.resolve(groupAnswer(request.schema)),
        );

        const outcome = await runMethodologyGroups(
            { ...PASS, requests: list },
            deps,
        );

        expect(deps.call).toHaveBeenCalledTimes(5);
        expect(maxInFlight()).toBe(METHODOLOGY_GROUP_PARALLEL);
        expect(outcome.usage).toEqual({
            promptTokens: 500,
            completionTokens: 100,
            totalTokens: 600,
        });
        expect(outcome.parts).toHaveLength(5);
        expect(outcome.model).toBe('bitrix/bitrixgpt-5.5');
        expect(
            (
                outcome.result as { checkpoints: { code: string }[] }
            ).checkpoints.map(entry => entry.code),
        ).toEqual(ORDER);
        expect(deps.settleFailure).not.toHaveBeenCalled();
        expect(deps.warn).not.toHaveBeenCalled();
    });

    it('одна группа сорвалась: проход идёт дальше, группа в списке непроверенных, сбой в журнал и тревогу', async () => {
        const failure = new Error('таймаут');
        const { deps } = makeDeps(request =>
            request.group === 'demo'
                ? Promise.reject(failure)
                : Promise.resolve(groupAnswer(request.schema)),
        );

        const outcome = await runMethodologyGroups(
            { ...PASS, requests: requests() },
            deps,
        );

        expect(
            (outcome.result as { groupsUnchecked?: string[] }).groupsUnchecked,
        ).toEqual(['demo']);
        expect(outcome.parts).toHaveLength(3);
        expect(outcome.usage.totalTokens).toBe(360);
        expect(deps.settleFailure).toHaveBeenCalledTimes(1);
        expect(deps.settleFailure).toHaveBeenCalledWith(
            expect.objectContaining({ group: 'demo' }),
            failure,
        );
        expect(deps.warn).toHaveBeenCalledWith(
            expect.stringContaining('не проверены группы demo из 4'),
        );
    });

    it('сорвались все запросы — ошибка первого бросается, как у одного запроса', async () => {
        const { deps } = makeDeps(request =>
            Promise.reject(new Error(`сбой ${request.group}`)),
        );

        await expect(
            runMethodologyGroups({ ...PASS, requests: requests() }, deps),
        ).rejects.toThrow('сбой needs');
        expect(deps.settleFailure).not.toHaveBeenCalled();
    });

    it('расход прохода по вызовам: у режима групп — ответы запросов, иначе — сам ответ', () => {
        const single = completion({});
        const parts = [completion({}), completion({})];
        expect(methodologyCompletionsOf(null)).toEqual([]);
        expect(methodologyCompletionsOf(single)).toEqual([single]);
        expect(
            methodologyCompletionsOf({ ...completion({}), parts } as never),
        ).toBe(parts);
    });
});
