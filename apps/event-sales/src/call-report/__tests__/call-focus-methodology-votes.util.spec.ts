import type { VibecodeStructuredCompletionWithUsage } from '@lib/vibecode';
import { buildMethodologyGroupRequests } from '../contracts/methodology-pass-groups.contract';
import type { MethodologyPassRequest } from '../contracts/methodology-pass-groups.contract';
import {
    modelCheckpointsFor,
    buildMethodologyPassPrompt,
    buildMethodologyPassSchema,
} from '../contracts/methodology-pass.contract';
import type { MethodologyGroupsDeps } from '../services/call-focus-methodology-groups.util';
import type {
    MethodologyGroupsPassSpec,
    MethodologySinglePassSpec,
} from '../services/call-focus-methodology.util';
import { runMethodologyVotes } from '../services/call-focus-methodology-votes.util';
import { groupAnswer, groupedMethodology } from './methodology-groups.fixture';

const USAGE = { promptTokens: 100, completionTokens: 10, totalTokens: 110 };

const methodology = groupedMethodology();
const GROUPS: MethodologyGroupsPassSpec = {
    key: 'methodology',
    label: 'методика «Новый клиент»',
    mode: 'groups',
    requests: buildMethodologyGroupRequests(methodology, 'presentation'),
    order: modelCheckpointsFor(methodology, 'presentation').map(
        checkpoint => checkpoint.code,
    ),
    votes: 3,
};

/** Ответ попытки: по запросу и номеру вызова этого запроса (с нуля). */
type Answer = (request: MethodologyPassRequest, call: number) => unknown;

function makeDeps(answer: Answer = request => groupAnswer(request.schema)) {
    const calls = new Map<string, number>();
    let active = 0;
    let peak = 0;
    const deps = {
        call: jest.fn(
            async (
                request: MethodologyPassRequest,
            ): Promise<VibecodeStructuredCompletionWithUsage> => {
                const call = calls.get(request.group) ?? 0;
                calls.set(request.group, call + 1);
                active += 1;
                peak = Math.max(peak, active);
                await new Promise(resolve => setTimeout(resolve, 1));
                active -= 1;
                const result = answer(request, call);
                if (result instanceof Error) throw result;
                return { result, usage: USAGE, model: 'bitrix/test' };
            },
        ),
        settleFailures: jest.fn().mockResolvedValue(undefined),
        warn: jest.fn(),
    } satisfies MethodologyGroupsDeps;
    return {
        deps,
        callsOf: (group: string) => calls.get(group) ?? 0,
        peak: () => peak,
    };
}

/** Ответ группы, где пункт `code` получает статус `status`. */
const withStatus = (
    request: MethodologyPassRequest,
    code: string,
    status: string,
): unknown => {
    const base = groupAnswer(request.schema) as {
        checkpoints: Record<string, unknown>[];
    };
    return {
        ...base,
        checkpoints: base.checkpoints.map(item =>
            item.code === code ? { ...item, status, quote: null } : item,
        ),
    };
};

type Result = {
    checkpoints: Record<string, unknown>[];
    groupsUnchecked?: string[];
    spirals: unknown;
};
const pointOf = (result: unknown, code: string) =>
    (result as Result).checkpoints.find(item => item.code === code);

/**
 * Голосование прохода «методика» (`passVotes: 3`, 04.12.2026): три попытки
 * на группу, сведение большинством, тот же предел одновременных запросов.
 */
describe('runMethodologyVotes: режим групп', () => {
    it('три попытки на каждую группу пунктов, спирали — одна; ответы сведены, расход по каждому вызову', async () => {
        const { deps, callsOf } = makeDeps((request, call) =>
            request.group === 'needs' && call === 0
                ? withStatus(request, 'pres.needs', 'missed')
                : groupAnswer(request.schema),
        );

        const completion = await runMethodologyVotes(GROUPS, deps);

        expect(callsOf('needs')).toBe(3);
        expect(callsOf('demo')).toBe(3);
        expect(callsOf('default')).toBe(3);
        expect(callsOf('spirals')).toBe(1);
        expect(completion.parts).toHaveLength(10);
        expect(completion.usage.totalTokens).toBe(10 * 110);
        expect(pointOf(completion.result, 'pres.needs')).toMatchObject({
            status: 'done',
            quote: 'Итак, вам важны практика и формы.',
            votes: { done: 2, missed: 1 },
        });
        expect(pointOf(completion.result, 'pres.step')).not.toHaveProperty(
            'votes',
        );
        expect((completion.result as Result).spirals).toHaveLength(1);
        expect(completion.result).not.toHaveProperty('groupsUnchecked');
        expect(deps.settleFailures).not.toHaveBeenCalled();
    });

    it('одновременных запросов не больше прежнего предела (три)', async () => {
        const { deps, peak } = makeDeps();
        await runMethodologyVotes(GROUPS, deps);
        expect(deps.call).toHaveBeenCalledTimes(10);
        expect(peak()).toBeLessThanOrEqual(3);
        expect(peak()).toBeGreaterThan(1);
    });

    it('одна попытка падает и после повтора — голосуют две; сбой места не тревожит', async () => {
        // Очередь вызовов общая (FIFO): попытки demo — вызовы 0, 1, 2,
        // повтор первой попытки встаёт в конец — вызов 3.
        const { deps, callsOf } = makeDeps((request, call) => {
            if (request.group !== 'demo') return groupAnswer(request.schema);
            if (call === 0 || call === 3) return new Error('timeout');
            return call === 2
                ? withStatus(request, 'pres.step', 'not_applicable')
                : groupAnswer(request.schema);
        });

        const completion = await runMethodologyVotes(GROUPS, deps);

        // Попытка 1: вызов и повтор упали; попытки 2 и 3 — по одному вызову.
        expect(callsOf('demo')).toBe(4);
        expect(pointOf(completion.result, 'pres.step')).toMatchObject({
            unstable: true,
            votes: { missed: 1, not_applicable: 1 },
        });
        expect(deps.settleFailures).not.toHaveBeenCalled();
        expect(deps.warn).toHaveBeenCalledWith(
            expect.stringContaining('повтор попытки 1 запроса demo'),
        );
    });

    it('из трёх попыток ответила одна — её выводы как есть и предупреждение с кодом группы', async () => {
        // Ответила только третья попытка (вызов 2); повторы первых двух
        // тоже падают.
        const { deps } = makeDeps((request, call) => {
            if (request.group !== 'needs') return groupAnswer(request.schema);
            return call === 2
                ? withStatus(request, 'pres.needs', 'missed')
                : new Error('timeout');
        });

        const completion = await runMethodologyVotes(GROUPS, deps);

        expect(pointOf(completion.result, 'pres.needs')).toEqual({
            code: 'pres.needs',
            status: 'missed',
            quote: null,
            startSec: null,
            endSec: null,
        });
        expect(deps.warn).toHaveBeenCalledWith(
            'Проход «методика «Новый клиент»», группа «needs»: голосование по методике не состоялось: из трёх ответов получен один',
        );
    });

    it('все три попытки группы падают — группа в groupsUnchecked, сбой — в журнал, проход идёт дальше', async () => {
        const failure = new Error('timeout');
        const { deps } = makeDeps(request =>
            request.group === 'demo' ? failure : groupAnswer(request.schema),
        );

        const completion = await runMethodologyVotes(GROUPS, deps);

        expect((completion.result as Result).groupsUnchecked).toEqual(['demo']);
        expect(pointOf(completion.result, 'pres.step')).toBeUndefined();
        expect(deps.settleFailures).toHaveBeenCalledWith(
            [{ request: GROUPS.requests[1], error: failure }],
            false,
        );
    });

    it('сорвались все места — ошибка первого бросается, тревогу решает settleFailures', async () => {
        const failure = new Error('LLM недоступна');
        const { deps } = makeDeps(() => failure);

        await expect(runMethodologyVotes(GROUPS, deps)).rejects.toBe(failure);
        expect(deps.settleFailures).toHaveBeenCalledWith(
            expect.any(Array),
            true,
        );
    });
});

describe('runMethodologyVotes: режим одного запроса', () => {
    const SINGLE: MethodologySinglePassSpec = {
        key: 'methodology',
        label: 'методика «Новый клиент»',
        mode: 'single',
        prompt: buildMethodologyPassPrompt(
            { ...methodology, passMode: 'single' },
            'presentation',
        ),
        schema:
            buildMethodologyPassSchema(
                { ...methodology, passMode: 'single' },
                'presentation',
            ) ?? {},
        votes: 3,
        order: GROUPS.order,
    };

    it('три попытки всего запроса; сведённый ответ несёт спирали первого ответа', async () => {
        const { deps, callsOf } = makeDeps((request, call) =>
            call === 1
                ? withStatus(request, 'pres.price', 'missed')
                : groupAnswer(request.schema),
        );

        const completion = await runMethodologyVotes(SINGLE, deps);

        expect(callsOf('default')).toBe(3);
        expect(deps.call.mock.calls[0][0]).toMatchObject({
            prompt: SINGLE.prompt,
            schema: SINGLE.schema,
            codes: GROUPS.order,
        });
        expect(pointOf(completion.result, 'pres.price')).toMatchObject({
            status: 'done',
            votes: { done: 2, missed: 1 },
        });
        expect((completion.result as Result).spirals).toHaveLength(1);
        expect(completion.result).not.toHaveProperty('groupsUnchecked');
    });

    it('все попытки упали — ошибка бросается (волна разбора решает повтор)', async () => {
        const failure = new Error('timeout');
        const { deps } = makeDeps(() => failure);
        await expect(runMethodologyVotes(SINGLE, deps)).rejects.toBe(failure);
    });
});
