import type {
    Methodology,
    MethodologyCheckpoint,
    ResolvedMethodology,
    TranscriptSegment,
} from '@lib/call-lib';
import type { VibecodeStructuredCompletionWithUsage } from '@lib/vibecode';
import type { AgentCallAnalysisDto } from '../../agent-gate/dto/agent-analysis-request.dto';
import {
    quoteCheckKeyOf,
    type QuoteCheckRequest,
} from '../contracts/methodology-quote-check.contract';
import {
    verifyMethodologyOfDto,
    type QuoteCheckDeps,
} from '../services/call-focus-methodology-verify.util';

/**
 * Проверка вердиктов методики без сервиса разбора (02.12.2026): реплики,
 * ответ прохода и подставная модель проверки цитат. Ответ прохода: tasks и
 * step — цитаты менеджера (уходят модели), budget — слова клиента у пункта
 * о словах менеджера, invented — выдуманная цитата.
 */

export const SEGMENTS: TranscriptSegment[] = [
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

export const checkpoint = (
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

export const methodologyOf = (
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

export const DTO = {
    callType: 'presentation',
    sections: [],
} as unknown as AgentCallAnalysisDto;

export const done = (code: string, quote: string) => ({
    code,
    status: 'done',
    quote,
    startSec: null,
    endSec: null,
});

export const PASS = {
    checkpoints: [
        done('pres.tasks', 'Какие задачи вы сейчас решаете в отделе закупок'),
        // Слова клиента у пункта о словах менеджера.
        done('pres.budget', 'Бюджет у нас примерно сто тысяч в год'),
        done('pres.step', 'Давайте встретимся в четверг в одиннадцать утра'),
        done('pres.invented', 'Мы дадим скидку двадцать процентов навсегда'),
    ],
    spirals: null,
};

/** Спорные пункты по проверкам кодом у PASS — модель их не меняет. */
export const CODE_DISPUTES = {
    'pres.budget': ['wrong_speaker'],
    'pres.invented': ['quote_not_found'],
};

export const completion = (
    result: unknown,
): VibecodeStructuredCompletionWithUsage => ({
    result,
    usage: { promptTokens: 300, completionTokens: 20, totalTokens: 320 },
    model: 'bitrix/test',
});

/** Ответ модели на запрос проверки. */
export type QuoteAnswer = (request: QuoteCheckRequest) => Promise<unknown>;

/**
 * Подставная модель: по пунктам из verdicts — ответ под ключом пункта в
 * запросе, остальные пропускает (как пустой ответ на проде).
 */
export const answering =
    (verdicts: Readonly<Record<string, boolean>>): QuoteAnswer =>
    request =>
        Promise.resolve(
            Object.fromEntries(
                request.codes.flatMap((code, index): [string, boolean][] =>
                    code in verdicts
                        ? [[quoteCheckKeyOf(index), verdicts[code]]]
                        : [],
                ),
            ),
        );

/** Ответы модели по очереди вызовов — для одного набора пунктов. */
export const inTurn = (...answers: unknown[]): QuoteAnswer => {
    let turn = 0;
    return () => Promise.resolve(answers[turn++]);
};

export const makeDeps = (answer: QuoteAnswer) => {
    const deps = {
        call: jest.fn(async (request: QuoteCheckRequest) =>
            completion(await answer(request)),
        ),
        settleFailure: jest.fn().mockResolvedValue(undefined),
        warn: jest.fn(),
    } satisfies QuoteCheckDeps;
    return deps;
};

export const verify = (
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
