import { createHash } from 'crypto';
import {
    CallTypeRegistryService,
    POLYANSKY_METHODOLOGY,
    type ResolvedMethodology,
} from '@lib/call-lib';
import { CallDeepAnalysisService } from '../services/call-deep-analysis.service';
import { CallFocusAnalysisService } from '../services/call-focus-analysis.service';
import { noLongCall } from './call-long-input.fake';

/**
 * Общая подстановка для спек правил разбора портала (02.12.2026): фокус- и
 * цельный разбор на подставной модели, которая запоминает каждое задание.
 * Материалы базы знаний и реестр типов — непустые, чтобы задание было
 * собрано целиком, как в бою.
 */

export const RULES_DOMAIN = 'garantservisvoronezh.bitrix24.ru';

const USAGE = { promptTokens: 100, completionTokens: 20, totalTokens: 120 };

/** Одно обращение к модели: задание, сообщение и имя схемы ответа. */
export interface CapturedLlmCall {
    system: string;
    user: string;
    schema: string;
}

/**
 * Ответы проходов по схемам: раздел «Выявление потребностей» модель
 * оценила как актуальный — страховка правила должна его снять.
 */
export const RULES_FOCUS_RESPONSES: Readonly<
    Record<string, Record<string, unknown>>
> = {
    call_focus_form: {
        sections: [{ section: 'GREETING', relevance: 100, score: 8 }],
    },
    call_focus_content: {
        sections: [
            {
                section: 'NEEDS',
                relevance: 60,
                score: 3,
                analysis: 'Потребности не выявлены',
                advice: 'Задавать вопросы о задачах',
            },
            { section: 'PRESENTATION', relevance: 20, score: 5 },
        ],
        needsFound: false,
    },
    call_focus_movement: {
        sections: [{ section: 'OBJECTIONS', relevance: 70, score: 6 }],
    },
    call_focus_closing: {
        sections: [{ section: 'CLOSING', relevance: 80, score: 7 }],
        nextStep: { set: true, description: 'показ системы', date: null },
    },
    call_focus_synthesis: { summary: 'Итог', score: 6 },
    call_focus_methodology: { checkpoints: [], spirals: null },
    call_deep_analysis: {
        sections: [
            { section: 'GREETING', relevance: 100, score: 8 },
            { section: 'NEEDS', relevance: 60, score: 3 },
        ],
        score: 6,
    },
};

/** Подставная модель: отвечает по схеме и запоминает задания. */
export function makeRulesLlm(
    responses: Readonly<
        Record<string, Record<string, unknown>>
    > = RULES_FOCUS_RESPONSES,
) {
    const calls: CapturedLlmCall[] = [];
    const llm = {
        structuredCompletionWithUsage: jest.fn(
            (system: string, user: string, schema: string) => {
                calls.push({ system, user, schema });
                return Promise.resolve({
                    result: responses[schema] ?? { sections: [] },
                    usage: USAGE,
                    model: 'bitrix/bitrixgpt-5.5',
                });
            },
        ),
        reportExhausted: jest.fn().mockResolvedValue(undefined),
    };
    return { llm, calls };
}

/** Материалы базы знаний: у каждого вида — свой непустой текст. */
const materialsStub = () => ({
    collect: jest.fn((_domain: string, requests: { kind: string }[]) =>
        Promise.resolve(
            requests.map(request => ({
                kind: request.kind,
                text: `Материал «${request.kind}» портала.`,
                chars: 30,
                truncated: false,
            })),
        ),
    ),
});

/** Встроенный реестр типов: профили всех типов, как на портале без документов. */
const registryStub = () => ({
    resolve: jest
        .fn()
        .mockResolvedValue(new CallTypeRegistryService({} as never).builtin()),
});

/** Методика Полянского портала — у неё есть проход для холодного и звонка под показ. */
export const POLYANSKY_RESOLVED: ResolvedMethodology = {
    methodology: POLYANSKY_METHODOLOGY,
    scope: 'portal',
    source: 'builtin',
    versionTag: `${POLYANSKY_METHODOLOGY.code}@${POLYANSKY_METHODOLOGY.version}`,
};

/** Фокус-разбор с настройками портала `settings` (как их отдаёт resolve). */
export function makeFocusService(
    settings: Record<string, unknown>,
    options: {
        methodology?: ResolvedMethodology | null;
        withCheckPresentation?: boolean;
        responses?: Readonly<Record<string, Record<string, unknown>>>;
    } = {},
) {
    const { llm, calls } = makeRulesLlm(options.responses);
    const reportSettings = {
        resolve: jest.fn().mockResolvedValue(settings),
    };
    const service = new CallFocusAnalysisService(
        llm as never,
        materialsStub() as never,
        registryStub() as never,
        {
            resolve: jest.fn().mockResolvedValue({
                withCheckPresentation: options.withCheckPresentation ?? false,
            }),
        } as never,
        reportSettings as never,
        {
            resolve: jest.fn().mockResolvedValue(options.methodology ?? null),
        } as never,
        noLongCall() as never,
    );
    return { service, llm, calls, reportSettings };
}

/** Цельный разбор с настройками портала `settings`. */
export function makeDeepService(
    settings: Record<string, unknown>,
    withCheckPresentation = false,
) {
    const { llm, calls } = makeRulesLlm();
    const service = new CallDeepAnalysisService(
        llm as never,
        {
            readAll: jest.fn((_domain: string, kind: string) =>
                Promise.resolve([{ kind, text: `Методичка «${kind}».` }]),
            ),
        } as never,
        registryStub() as never,
        {
            resolve: jest.fn().mockResolvedValue({ withCheckPresentation }),
        } as never,
        { resolve: jest.fn().mockResolvedValue(settings) } as never,
        noLongCall() as never,
    );
    return { service, calls };
}

/** Задание вызова по имени схемы (первое такое обращение). */
export function systemOf(
    calls: readonly CapturedLlmCall[],
    schema: string,
): string {
    const call = calls.find(item => item.schema === schema);
    if (!call) throw new Error(`нет обращения к модели со схемой ${schema}`);
    return call.system;
}

/** Отпечаток заданий набора обращений: схема и sha256 задания, по порядку схем. */
export function promptFingerprint(
    calls: readonly CapturedLlmCall[],
): Record<string, string> {
    return Object.fromEntries(
        [...calls]
            .sort((left, right) => left.schema.localeCompare(right.schema))
            .map(call => [
                call.schema,
                createHash('sha256').update(call.system).digest('hex'),
            ]),
    );
}

/**
 * Разбор в том виде, в каком он ложится в ais (JSON): поле со значением
 * undefined (объявленное поле класса DTO) не сохраняется.
 */
export function persisted(value: unknown): Record<string, unknown> {
    return JSON.parse(JSON.stringify(value ?? {})) as Record<string, unknown>;
}
