import { Logger } from '@nestjs/common';
import type { ResolvedMethodology } from '@lib/call-lib';
import { CallFocusAnalysisService } from '../services/call-focus-analysis.service';
import { buildMethodologyPass } from '../services/call-focus-methodology.util';
import { noLongCall } from './call-long-input.fake';
import {
    groupAnswer,
    groupedResolved,
    schemaCodes,
} from './methodology-groups.fixture';

const DOMAIN = 'new.bitrix24.ru';
const USAGE = { promptTokens: 9000, completionTokens: 400, totalTokens: 9400 };

/** Подставная модель: методика — ответ группы по схеме, иначе пустой фокус. */
function makeService(registry: ResolvedMethodology | null = null) {
    let methodologyCall = 0;
    const llm = {
        structuredCompletionWithUsage: jest.fn(
            (
                _system: string,
                _user: string,
                schemaName: string,
                schema: unknown,
            ): Promise<unknown> => {
                if (schemaName !== 'call_focus_methodology') {
                    return Promise.resolve({
                        result:
                            schemaName === 'call_focus_synthesis'
                                ? { summary: 'Итог', score: 8 }
                                : { sections: [] },
                        usage: USAGE,
                        model: 'bitrix/bitrixgpt-5.5',
                        provider: 'vibecode',
                    });
                }
                // Первый ответ по группе нужд «пропущено» — голоса разойдутся.
                const call = methodologyCall++;
                const answer = groupAnswer(schema) as {
                    checkpoints: { code: string; status: string }[];
                };
                if (call === 0) {
                    answer.checkpoints = answer.checkpoints.map(item =>
                        item.code === 'pres.needs'
                            ? { ...item, status: 'missed' }
                            : item,
                    );
                }
                return Promise.resolve({
                    result: answer,
                    usage: USAGE,
                    model: 'bitrix/bitrixgpt-5.5',
                    provider: 'vibecode',
                });
            },
        ),
        reportExhausted: jest.fn().mockResolvedValue(undefined),
    };
    const service = new CallFocusAnalysisService(
        llm as never,
        {
            collect: jest.fn((_domain: string, requests: { kind: string }[]) =>
                Promise.resolve(
                    requests.map(request => ({
                        kind: request.kind,
                        text: '',
                        chars: 0,
                        truncated: false,
                    })),
                ),
            ),
        } as never,
        { resolve: jest.fn().mockResolvedValue({ types: {} }) } as never,
        {
            resolve: jest
                .fn()
                .mockResolvedValue({ withCheckPresentation: false }),
        } as never,
        {
            resolve: jest
                .fn()
                .mockResolvedValue({ presentationStrictness: 'strict' }),
        } as never,
        { resolve: jest.fn().mockResolvedValue(registry) } as never,
        noLongCall() as never,
    );
    /** Вызовы прохода методики — коды пунктов из схемы, по порядку. */
    const methodologyCalls = () =>
        (llm.structuredCompletionWithUsage.mock.calls as unknown[][])
            .filter(call => call[2] === 'call_focus_methodology')
            .map(call => schemaCodes(call[3]));
    return { service, methodologyCalls };
}

const voted = (): ResolvedMethodology => {
    const resolved = groupedResolved();
    return {
        ...resolved,
        methodology: { ...resolved.methodology, passVotes: 3 },
    };
};

/**
 * Голосование прохода «методика» в сервисе разбора (04.12.2026): каждый
 * запрос группы — три попытки той же роли (call_focus_methodology), без
 * passVotes запросы прежние.
 */
/** Журнал сервиса: строки log — для строки итога разбора. */
let logSpy: jest.SpyInstance;

describe('CallFocusAnalysisService: проход методики с голосованием', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        logSpy = jest
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('описание прохода без passVotes и с passVotes: 1 — без новых полей; с 3 — голосование', () => {
        const plain = groupedResolved();
        const single = (
            resolved: ResolvedMethodology,
        ): ResolvedMethodology => ({
            ...resolved,
            methodology: { ...resolved.methodology, passMode: 'single' },
        });
        const one: ResolvedMethodology = {
            ...plain,
            methodology: { ...plain.methodology, passVotes: 1 },
        };
        for (const resolved of [plain, one, single(plain), single(one)]) {
            expect(
                Object.keys(
                    buildMethodologyPass(resolved, 'presentation') ?? {},
                ),
            ).toEqual(expect.not.arrayContaining(['votes']));
        }
        expect(
            Object.keys(
                buildMethodologyPass(single(plain), 'presentation') ?? {},
            ),
        ).toEqual(['key', 'label', 'mode', 'prompt', 'schema']);
        expect(buildMethodologyPass(voted(), 'presentation')).toMatchObject({
            mode: 'groups',
            votes: 3,
        });
        expect(
            buildMethodologyPass(single(voted()), 'presentation'),
        ).toMatchObject({
            mode: 'single',
            votes: 3,
            order: [
                'pres.needs',
                'pres.demo_swap',
                'pres.client_wants',
                'pres.price',
                'pres.step',
            ],
        });
    });

    it('без passVotes — прежние четыре запроса (три группы и спирали)', async () => {
        const { service, methodologyCalls } = makeService();
        await service.runMethodologyPass(
            DOMAIN,
            'текст',
            'presentation',
            groupedResolved(),
        );
        expect(methodologyCalls()).toEqual([
            ['pres.needs', 'pres.client_wants'],
            ['pres.demo_swap', 'pres.step'],
            ['pres.price'],
            [],
        ]);
    });

    it('passVotes: 3 — три запроса на группу той же роли, спирали один раз; токены всех вызовов', async () => {
        const { service, methodologyCalls } = makeService();
        const outcome = await service.runMethodologyPass(
            DOMAIN,
            'текст',
            'presentation',
            voted(),
        );
        const calls = methodologyCalls();
        expect(calls).toHaveLength(10);
        expect(
            calls.filter(codes => codes.includes('pres.needs')),
        ).toHaveLength(3);
        expect(calls.filter(codes => codes.length === 0)).toHaveLength(1);
        expect(outcome?.tokens).toBe(10 * 9400);
        const needs = (
            outcome?.result as { checkpoints: Record<string, unknown>[] }
        ).checkpoints.find(item => item.code === 'pres.needs');
        expect(needs).toMatchObject({
            status: 'done',
            votes: { done: 2, missed: 1 },
        });
    });

    it('штатный разбор с голосованием: сведённый ответ доходит до итога методики, расход — по каждому вызову', async () => {
        const { service, methodologyCalls } = makeService(voted());

        const dto = await service.run(DOMAIN, 'текст', 'presentation');

        expect(methodologyCalls()).toHaveLength(10);
        expect(dto?.incompleteParts ?? []).toEqual([]);
        const needs = dto?.methodology?.checkpoints.find(
            item => item.code === 'pres.needs',
        );
        expect(needs).toMatchObject({
            status: 'done',
            votes: { done: 2, missed: 1 },
        });
        expect(needs).not.toHaveProperty('unstable');
        // Четыре фокуса, синтез и десять запросов методики.
        expect(dto?.usage?.calls).toBe(15);
        // Журнал итога: рядом со «спорных» — «неустойчивых N» (и при нуле).
        expect(
            summaryLines().some(line => line.includes(', неустойчивых 0')),
        ).toBe(true);
    });

    it('штатный разбор без голосования — строка итога без «неустойчивых»', async () => {
        const { service } = makeService(groupedResolved());

        await service.run(DOMAIN, 'текст', 'presentation');

        const lines = summaryLines();
        expect(lines.length).toBeGreaterThan(0);
        expect(lines.some(line => line.includes('неустойчивых'))).toBe(false);
    });
});

/** Строки журнала итога разбора (ограничители и методика). */
const summaryLines = (): string[] =>
    (logSpy.mock.calls as unknown[][])
        .map(call => String(call[0]))
        .filter(line => line.includes('ограничителей сработало'));
