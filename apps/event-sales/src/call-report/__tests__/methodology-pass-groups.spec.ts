import { LlmUnavailableError } from '@lib/llm-gateway';
import type { VibecodeStructuredCompletionWithUsage } from '@lib/vibecode';
import {
    buildMethodologyGroupRequests,
    hasUncheckedGroups,
    isUsableGroupAnswer,
    mergeMethodologyGroupAnswers,
    type MethodologyPassRequest,
} from '../contracts/methodology-pass-groups.contract';
import {
    METHODOLOGY_GROUP_PARALLEL,
    methodologyCompletionsOf,
    runMethodologyGroups,
    settleGroupFailures,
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
        // Ответ с непроверенными группами — неполный проход.
        expect(hasUncheckedGroups(merged)).toBe(true);
        expect(hasUncheckedGroups({ checkpoints: [], spirals: null })).toBe(
            false,
        );
        expect(hasUncheckedGroups(null)).toBe(false);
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

    it('запрос спиралей ответил spirals: null — годный ответ и остаётся null, как в одном запросе; без поля — мусор', () => {
        const spirals = requests()[3];

        const empty = mergeMethodologyGroupAnswers(ORDER, [
            { request: spirals, result: { checkpoints: [], spirals: null } },
        ]);
        expect(empty.spirals).toBeNull();
        expect(empty.groupsUnchecked).toBeUndefined();
        expect(
            isUsableGroupAnswer({
                request: spirals,
                result: { checkpoints: [], spirals: null },
            }),
        ).toBe(true);

        const garbage = mergeMethodologyGroupAnswers(ORDER, [
            { request: spirals, result: { checkpoints: [] } },
        ]);
        expect(garbage.groupsUnchecked).toEqual(['spirals']);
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
            settleFailures: jest.fn().mockResolvedValue(undefined),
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
        expect(deps.settleFailures).not.toHaveBeenCalled();
        expect(deps.warn).not.toHaveBeenCalled();
    });

    it('одна группа сорвалась и на повторе: проход идёт дальше, группа в списке непроверенных, сбой — одним вызовом', async () => {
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

        // Четыре запроса и один повтор группы demo.
        expect(deps.call).toHaveBeenCalledTimes(5);
        expect(
            (outcome.result as { groupsUnchecked?: string[] }).groupsUnchecked,
        ).toEqual(['demo']);
        expect(outcome.parts).toHaveLength(3);
        expect(outcome.usage.totalTokens).toBe(360);
        expect(deps.settleFailures).toHaveBeenCalledTimes(1);
        const [failures, passFailed] = deps.settleFailures.mock
            .calls[0] as unknown as [
            { request: MethodologyPassRequest; error: unknown }[],
            boolean,
        ];
        expect(failures.map(item => [item.request.group, item.error])).toEqual([
            ['demo', failure],
        ]);
        expect(passFailed).toBe(false);
        expect(deps.warn).toHaveBeenCalledWith(
            expect.stringContaining('повтор групп demo'),
        );
        expect(deps.warn).toHaveBeenCalledWith(
            expect.stringContaining('не проверены группы demo из 4'),
        );
    });

    it('группа сорвалась один раз — повтор удался: всё проверено, сбоев нет', async () => {
        let demoCalls = 0;
        const { deps } = makeDeps(request => {
            if (request.group === 'demo' && demoCalls++ === 0) {
                return Promise.reject(new Error('таймаут'));
            }
            return Promise.resolve(groupAnswer(request.schema));
        });

        const outcome = await runMethodologyGroups(
            { ...PASS, requests: requests() },
            deps,
        );

        expect(deps.call).toHaveBeenCalledTimes(5);
        expect(
            (outcome.result as { groupsUnchecked?: string[] }).groupsUnchecked,
        ).toBeUndefined();
        expect(
            (
                outcome.result as { checkpoints: { code: string }[] }
            ).checkpoints.map(entry => entry.code),
        ).toEqual(ORDER);
        expect(outcome.parts).toHaveLength(4);
        expect(deps.settleFailures).not.toHaveBeenCalled();
    });

    it('мусор в ответе группы — повтор; расход считается и у негодного ответа', async () => {
        let demoCalls = 0;
        const { deps } = makeDeps(request =>
            Promise.resolve(
                request.group === 'demo' && demoCalls++ === 0
                    ? { checkpoints: [], spirals: null }
                    : groupAnswer(request.schema),
            ),
        );

        const outcome = await runMethodologyGroups(
            { ...PASS, requests: requests() },
            deps,
        );

        expect(deps.call).toHaveBeenCalledTimes(5);
        expect(
            (outcome.result as { groupsUnchecked?: string[] }).groupsUnchecked,
        ).toBeUndefined();
        expect(outcome.parts).toHaveLength(5);
        expect(outcome.usage.totalTokens).toBe(600);
    });

    it('сорвались все запросы и повторы — сбои одним вызовом с пометкой «весь проход», затем ошибка первого', async () => {
        const { deps } = makeDeps(request =>
            Promise.reject(new Error(`сбой ${request.group}`)),
        );

        await expect(
            runMethodologyGroups({ ...PASS, requests: requests() }, deps),
        ).rejects.toThrow('сбой needs');
        expect(deps.call).toHaveBeenCalledTimes(8);
        expect(deps.settleFailures).toHaveBeenCalledTimes(1);
        const [failures, passFailed] = deps.settleFailures.mock
            .calls[0] as unknown as [unknown[], boolean];
        expect(failures).toHaveLength(4);
        expect(passFailed).toBe(true);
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

/** Сбои групп после повтора: журнал по каждому, тревога — одна на проход. */
describe('settleGroupFailures', () => {
    const unavailable = (message: string) =>
        new LlmUnavailableError(message, [
            { provider: 'vibecode', transient: true },
        ]);
    const failuresOf = (...errors: unknown[]) =>
        requests()
            .slice(0, errors.length)
            .map((request, index) => ({ request, error: errors[index] }));
    const makeSettleDeps = () => ({
        warn: jest.fn(),
        reportExhausted: jest.fn().mockResolvedValue(undefined),
    });
    const context = (attempt: 1 | 2) => ({
        label: 'методика «Новый клиент»',
        schemaName: 'call_focus_methodology',
        domain: 'new.bitrix24.ru',
        attempt,
    });

    it('две группы сорвались на поставщике — в журнал обе, тревога одна', async () => {
        const deps = makeSettleDeps();
        const first = unavailable('никто не ответил');

        await settleGroupFailures(
            failuresOf(first, unavailable('и снова')),
            false,
            context(1),
            deps,
        );

        expect(deps.warn).toHaveBeenCalledTimes(2);
        expect(deps.reportExhausted).toHaveBeenCalledTimes(1);
        expect(deps.reportExhausted).toHaveBeenCalledWith(first, {
            schemaName: 'call_focus_methodology',
            domain: 'new.bitrix24.ru',
        });
    });

    it('весь проход не удался на первой попытке волны — тревогу отправит волна; на повторе — здесь, одну', async () => {
        const firstTry = makeSettleDeps();
        await settleGroupFailures(
            failuresOf(unavailable('a'), unavailable('b')),
            true,
            context(1),
            firstTry,
        );
        expect(firstTry.reportExhausted).not.toHaveBeenCalled();

        const secondTry = makeSettleDeps();
        await settleGroupFailures(
            failuresOf(unavailable('a'), unavailable('b')),
            true,
            context(2),
            secondTry,
        );
        expect(secondTry.reportExhausted).toHaveBeenCalledTimes(1);
    });

    it('сбой не на поставщике (не LlmUnavailableError) — только журнал', async () => {
        const deps = makeSettleDeps();

        await settleGroupFailures(
            failuresOf(new Error('таймаут')),
            false,
            context(2),
            deps,
        );

        expect(deps.warn).toHaveBeenCalledWith(
            expect.stringContaining('и после повтора: таймаут'),
        );
        expect(deps.reportExhausted).not.toHaveBeenCalled();
    });
});
