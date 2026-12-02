import type { TranscriptSegment } from '@lib/call-lib';
import {
    parseMethodology,
    type Methodology,
    type ResolvedMethodology,
} from '@lib/call-lib/call-report/methodology';

/**
 * Черновик новой методики с вида пунктов, словами клиента и группами
 * (01.12.2026) — как его шлёт админка в проверку черновика: сырой JSON.
 * Группы презентации по порядку конфига: needs (needs, client_wants),
 * demo (demo_swap, step), default (price) и запрос спиралей.
 */
export const GROUPED_CONFIG = {
    code: 'new-client',
    title: 'Новый клиент',
    version: '1.0.0',
    types: ['presentation'],
    passMode: 'groups',
    checkpoints: [
        {
            code: 'pres.needs',
            title: 'Резюмировал потребности вслух',
            types: ['presentation'],
            evidence: 'quote',
            mandatory: true,
            group: 'needs',
        },
        {
            code: 'pres.demo_swap',
            title: 'Подменил совместный просмотр демо-доступом',
            types: ['presentation'],
            evidence: 'quote',
            mandatory: true,
            kind: 'error',
            group: 'demo',
        },
        {
            code: 'pres.client_wants',
            title: 'Клиент сказал, что хочет работать с системой',
            types: ['presentation'],
            evidence: 'quote',
            mandatory: true,
            subject: 'client',
            group: 'needs',
        },
        {
            code: 'pres.price',
            title: 'Назвал цену после показа',
            types: ['presentation'],
            evidence: 'fact',
            mandatory: true,
        },
        {
            code: 'pres.step',
            title: 'Назначил следующий шаг',
            types: ['presentation'],
            evidence: 'quote',
            mandatory: true,
            group: 'demo',
        },
        {
            code: 'pres.step_rule',
            title: 'Следующий шаг назначен',
            types: ['presentation'],
            evidence: 'fact',
            mandatory: false,
            group: 'demo',
            rule: [{ op: 'is', field: 'nextStepSet', value: true }],
        },
    ],
    caps: [
        {
            code: 'cap.demo_swap',
            title: 'подменил показ демо-доступом',
            when: [{ op: 'checkpoint_done', checkpoint: 'pres.demo_swap' }],
            target: 'total',
            max: 4,
        },
    ],
    spirals: { enabled: true, minFull: 1, types: ['presentation'] },
};

/** Разобранный черновик. */
export function groupedMethodology(): Methodology {
    const parsed = parseMethodology(GROUPED_CONFIG);
    if (!parsed.ok) throw new Error(parsed.errors.join('; '));
    return parsed.value;
}

export const groupedResolved = (): ResolvedMethodology => ({
    methodology: groupedMethodology(),
    scope: 'portal',
    source: 'table',
    versionTag: 'new-client@1.0.0',
});

/** Ответы модели по пунктам: статус и цитата из SEGMENTS. */
export const GROUP_ANSWERS: Record<string, { status: string; quote: string }> =
    {
        'pres.needs': {
            status: 'done',
            quote: 'Итак, вам важны практика и формы.',
        },
        'pres.client_wants': {
            status: 'done',
            quote: 'Да, мы хотим работать с вашей системой.',
        },
        'pres.demo_swap': {
            status: 'done',
            quote: 'Я вам просто пришлю демо-доступ, посмотрите сами.',
        },
        'pres.step': { status: 'missed', quote: '' },
        'pres.price': { status: 'done', quote: '' },
    };

/** Реплики звонка: цитаты пунктов — у меток 01:00, 02:00, 03:00. */
export const GROUP_SEGMENTS: TranscriptSegment[] = [
    {
        startSec: 60.4,
        endSec: 64.8,
        speaker: 'unknown',
        text: 'Итак, вам важны практика и формы.',
    },
    {
        startSec: 120.2,
        endSec: 124.9,
        speaker: 'unknown',
        text: 'Да, мы хотим работать с вашей системой.',
    },
    {
        startSec: 180.1,
        endSec: 186.3,
        speaker: 'unknown',
        text: 'Я вам просто пришлю демо-доступ, посмотрите сами.',
    },
];

/** Виток спирали из ответа запроса спиралей. */
export const GROUP_SPIRAL = {
    need: 'практика',
    feature: 'поиск',
    link: 'по вашим делам',
    benefit: 'час вместо дня',
    question: 'подходит?',
    clientAnswer: 'да',
};

type JsonSchema = {
    properties?: {
        checkpoints?: {
            items?: { properties?: { code?: { enum?: string[] } } };
        };
        spirals?: { type?: unknown };
    };
};

/** Коды пунктов запроса из его схемы; у запроса спиралей — пусто. */
export const schemaCodes = (schema: unknown): string[] =>
    (schema as JsonSchema).properties?.checkpoints?.items?.properties?.code
        ?.enum ?? [];

/** Спрашивает ли запрос спирали (схема спиралей — массив). */
export const schemaAsksSpirals = (schema: unknown): boolean =>
    Array.isArray((schema as JsonSchema).properties?.spirals?.type);

/** Ответ модели на запрос группы по его схеме. */
export function groupAnswer(schema: unknown): Record<string, unknown> {
    const codes = schemaCodes(schema);
    return {
        checkpoints: codes.map(code => ({
            code,
            status: GROUP_ANSWERS[code]?.status ?? 'not_applicable',
            quote: GROUP_ANSWERS[code]?.quote || null,
            startSec: null,
            endSec: null,
        })),
        spirals: schemaAsksSpirals(schema) ? [GROUP_SPIRAL] : null,
    };
}
