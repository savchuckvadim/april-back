import type {
    Methodology,
    MethodologyCheckpoint,
    ResolvedMethodology,
    TranscriptSegment,
} from '@lib/call-lib';
import { LlmUnavailableError } from '@lib/llm-gateway';
import type { VibecodeStructuredCompletionWithUsage } from '@lib/vibecode';
import type { AgentCallAnalysisDto } from '../../agent-gate/dto/agent-analysis-request.dto';
import {
    QUOTE_CHECK_BATCH_MAX,
    QUOTE_CHECK_SCHEMA_NAME,
    type QuoteCheckRequest,
} from '../contracts/methodology-quote-check.contract';
import {
    quoteCheckDepsOf,
    verifyMethodologyOfDto,
    type QuoteCheckDeps,
} from '../services/call-focus-methodology-verify.util';

const SEGMENTS: TranscriptSegment[] = [
    {
        startSec: 0,
        endSec: 4,
        speaker: 'manager',
        text: 'Какие задачи вы сейчас решаете в отделе закупок?',
    },
    {
        startSec: 5,
        endSec: 9,
        speaker: 'client',
        text: 'Бюджет у нас примерно сто тысяч в год.',
    },
    {
        startSec: 10,
        endSec: 14,
        speaker: 'manager',
        text: 'Давайте встретимся в четверг в одиннадцать утра.',
    },
];

const checkpoint = (
    code: string,
    over: Partial<MethodologyCheckpoint> = {},
): MethodologyCheckpoint => ({
    code,
    title: `Пункт ${code}`,
    types: ['presentation'],
    evidence: 'quote',
    mandatory: true,
    ...over,
});

const methodologyOf = (
    verify: Methodology['verify'],
    checkpoints: MethodologyCheckpoint[] = [
        checkpoint('pres.tasks'),
        checkpoint('pres.budget'),
        checkpoint('pres.step'),
        checkpoint('pres.invented'),
    ],
): ResolvedMethodology => ({
    methodology: {
        code: 'verify',
        title: 'Проверка',
        version: '1.0.0',
        types: ['presentation'],
        principles: [],
        checkpoints,
        caps: [],
        spirals: { enabled: false, minFull: 0, types: [] },
        ...(verify === undefined ? {} : { verify }),
    },
    scope: 'portal',
    source: 'table',
    versionTag: 'verify@1.0.0',
});

const DTO = {
    callType: 'presentation',
    sections: [],
} as unknown as AgentCallAnalysisDto;

const done = (code: string, quote: string) => ({
    code,
    status: 'done',
    quote,
    startSec: null,
    endSec: null,
});

const PASS = {
    checkpoints: [
        done('pres.tasks', 'Какие задачи вы сейчас решаете в отделе закупок'),
        // Слова клиента у пункта о словах менеджера.
        done('pres.budget', 'Бюджет у нас примерно сто тысяч в год'),
        done('pres.step', 'Давайте встретимся в четверг в одиннадцать утра'),
        done('pres.invented', 'Мы дадим скидку двадцать процентов навсегда'),
    ],
    spirals: null,
};

const completion = (
    result: unknown,
): VibecodeStructuredCompletionWithUsage => ({
    result,
    usage: { promptTokens: 300, completionTokens: 20, totalTokens: 320 },
    model: 'bitrix/test',
});

const makeDeps = (answer: (request: QuoteCheckRequest) => Promise<unknown>) => {
    const deps = {
        call: jest.fn(async (request: QuoteCheckRequest) =>
            completion(await answer(request)),
        ),
        settleFailure: jest.fn().mockResolvedValue(undefined),
        warn: jest.fn(),
    } satisfies QuoteCheckDeps;
    return deps;
};

const verify = (
    resolved: ResolvedMethodology,
    deps: QuoteCheckDeps,
    pass: unknown = PASS,
    segments: readonly TranscriptSegment[] | null = SEGMENTS,
) =>
    verifyMethodologyOfDto(
        {
            dto: DTO,
            resolved,
            passResult: pass,
            talkRatioMax: null,
            segments,
        },
        deps,
    );

/**
 * Проверка вердиктов перед расчётом методики (02.12.2026): код по
 * репликам, затем (verify.quotes) модель по найденным цитатам; сбой
 * запроса не роняет разбор.
 */
describe('verifyMethodologyOfDto', () => {
    it('без verify — ничего: ни итога проверки, ни запросов', async () => {
        const deps = makeDeps(() => Promise.resolve({ checkpoints: [] }));
        const outcome = await verify(methodologyOf(undefined), deps);
        expect(outcome).toEqual({ completions: [] });
        expect(deps.call).not.toHaveBeenCalled();
        expect(
            await verifyMethodologyOfDto(
                {
                    dto: DTO,
                    resolved: null,
                    passResult: PASS,
                    talkRatioMax: null,
                    segments: SEGMENTS,
                },
                deps,
            ),
        ).toEqual({ completions: [] });
    });

    it('verify без quotes — только проверки кодом, модель не зовётся', async () => {
        const deps = makeDeps(() => Promise.resolve({ checkpoints: [] }));
        const outcome = await verify(methodologyOf({}), deps);
        expect(outcome).toEqual({
            verification: {
                disputes: {
                    'pres.budget': ['wrong_speaker'],
                    'pres.invented': ['quote_not_found'],
                },
            },
            completions: [],
        });
        expect(deps.call).not.toHaveBeenCalled();
    });

    it('quotes: модель спрашивается только по найденным неспорным цитатам; «не доказывает» — спорно, пропавший пункт — не спорный, но «не проверено»', async () => {
        const deps = makeDeps(() =>
            Promise.resolve({
                checkpoints: [{ code: 'pres.tasks', proves: false }],
            }),
        );
        const outcome = await verify(methodologyOf({ quotes: true }), deps);

        expect(deps.call).toHaveBeenCalledTimes(1);
        const [request] = deps.call.mock.calls[0];
        expect(request.codes).toEqual(['pres.tasks', 'pres.step']);
        expect(request.userContent).toContain(
            'Реплика после: Клиент: Бюджет у нас примерно сто тысяч в год.',
        );
        expect(outcome.verification).toEqual({
            disputes: {
                'pres.budget': ['wrong_speaker'],
                'pres.invented': ['quote_not_found'],
                'pres.tasks': ['quote_not_proving'],
            },
            // Модель по пункту не ответила — он в списке непроверенных.
            quotesUnchecked: ['pres.step'],
        });
        expect(outcome.completions).toHaveLength(1);
        expect(deps.warn).toHaveBeenCalledWith(
            expect.stringContaining('не ответила по пунктам pres.step'),
        );
    });

    it('запрос не удался — разбор идёт дальше: ничего не помечено моделью, коды — в quotesUnchecked', async () => {
        const failure = new Error('таймаут');
        const deps = makeDeps(() => Promise.reject(failure));
        const outcome = await verify(methodologyOf({ quotes: true }), deps);

        expect(deps.settleFailure).toHaveBeenCalledWith(
            expect.objectContaining({ codes: ['pres.tasks', 'pres.step'] }),
            failure,
        );
        expect(outcome).toEqual({
            verification: {
                disputes: {
                    'pres.budget': ['wrong_speaker'],
                    'pres.invented': ['quote_not_found'],
                },
                quotesUnchecked: ['pres.tasks', 'pres.step'],
            },
            completions: [],
        });
    });

    it('мусор вместо ответа — пункты не проверены, расход учтён', async () => {
        const deps = makeDeps(() => Promise.resolve('нет'));
        const outcome = await verify(methodologyOf({ quotes: true }), deps);
        expect(outcome.verification?.quotesUnchecked).toEqual([
            'pres.tasks',
            'pres.step',
        ]);
        expect(outcome.completions).toHaveLength(1);
        expect(deps.warn).toHaveBeenCalledWith(
            expect.stringContaining('ответ модели не разобран'),
        );
    });

    it(`больше ${QUOTE_CHECK_BATCH_MAX} найденных цитат — несколько запросов; сбой одного не трогает другие`, async () => {
        const count = QUOTE_CHECK_BATCH_MAX + 2;
        const segments: TranscriptSegment[] = Array.from(
            { length: count },
            (_, index) => ({
                startSec: index * 5,
                endSec: index * 5 + 4,
                speaker: 'manager',
                text: `Менеджер назвал пункт номер ${index} подробно и ясно.`,
            }),
        );
        const checkpoints = segments.map((_, index) => checkpoint(`p${index}`));
        const pass = {
            checkpoints: checkpoints.map((item, index) =>
                done(item.code, `назвал пункт номер ${index} подробно`),
            ),
            spirals: null,
        };
        const deps = makeDeps(request =>
            request.codes.length === QUOTE_CHECK_BATCH_MAX
                ? Promise.resolve({
                      checkpoints: request.codes.map(code => ({
                          code,
                          proves: code !== 'p3',
                      })),
                  })
                : Promise.reject(new Error('таймаут')),
        );

        const outcome = await verify(
            methodologyOf({ quotes: true }, checkpoints),
            deps,
            pass,
            segments,
        );

        expect(
            deps.call.mock.calls.map(([request]) => request.codes.length),
        ).toEqual([QUOTE_CHECK_BATCH_MAX, 2]);
        expect(outcome.verification).toEqual({
            disputes: { p3: ['quote_not_proving'] },
            quotesUnchecked: [`p${count - 2}`, `p${count - 1}`],
        });
    });
});

describe('quoteCheckDepsOf', () => {
    it('тот же шлюз, домен и модель, тревога отложена; сбой на поставщике — одна тревога, журнал с доменом', async () => {
        const llm = {
            structuredCompletionWithUsage: jest
                .fn()
                .mockResolvedValue(completion({ checkpoints: [] })),
            reportExhausted: jest.fn().mockResolvedValue(undefined),
        };
        const warn = jest.fn();
        const deps = quoteCheckDepsOf(
            llm as never,
            'gsr.bitrix24.ru',
            'bitrix/own',
            warn,
        );
        const request: QuoteCheckRequest = {
            codes: ['a'],
            prompt: 'ПРОМПТ',
            userContent: 'ПУНКТЫ',
            schema: { type: 'object' },
        };

        await deps.call(request);
        expect(llm.structuredCompletionWithUsage).toHaveBeenCalledWith(
            'ПРОМПТ',
            'ПУНКТЫ',
            QUOTE_CHECK_SCHEMA_NAME,
            { type: 'object' },
            'gsr.bitrix24.ru',
            { model: 'bitrix/own', deferExhaustedAlert: true },
        );

        await deps.settleFailure(
            request,
            new LlmUnavailableError('никто не ответил', [
                { provider: 'vibecode', transient: true },
            ]),
        );
        expect(llm.reportExhausted).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('Запрос проверки цитат методики'),
        );

        deps.warn('сообщение');
        expect(warn).toHaveBeenLastCalledWith('сообщение (gsr.bitrix24.ru)');
    });
});
