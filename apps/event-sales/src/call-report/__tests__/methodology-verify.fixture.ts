import type { TranscriptSegment } from '@lib/call-lib';
import {
    parseMethodology,
    type ResolvedMethodology,
} from '@lib/call-lib/call-report/methodology';

/**
 * Черновик методики с проверкой вердиктов (02.12.2026) — как его шлёт
 * админка: сырой JSON, один запрос прохода, verify с проверкой цитат
 * моделью. Ответ прохода: needs — цитата менеджера (модель скажет «не
 * доказывает»), client_wants — слова менеджера у пункта о клиенте, step —
 * выдуманная цитата, price — факт без цитаты, demo_swap — ошибка с цитатой.
 */
export const VERIFY_CONFIG = {
    code: 'verify-client',
    title: 'Проверка вердиктов',
    version: '1.0.0',
    types: ['presentation'],
    checkpoints: [
        {
            code: 'pres.needs',
            title: 'Выяснил потребность клиента',
            types: ['presentation'],
            evidence: 'quote',
            mandatory: true,
        },
        {
            code: 'pres.client_wants',
            title: 'Клиент сказал, что хочет работать с системой',
            types: ['presentation'],
            evidence: 'quote',
            mandatory: true,
            subject: 'client',
        },
        {
            code: 'pres.step',
            title: 'Назначил следующий шаг',
            types: ['presentation'],
            evidence: 'quote',
            mandatory: true,
        },
        {
            code: 'pres.price',
            title: 'Назвал цену после показа',
            types: ['presentation'],
            evidence: 'fact',
            mandatory: true,
        },
        {
            code: 'pres.demo_swap',
            title: 'Подменил совместный просмотр демо-доступом',
            types: ['presentation'],
            evidence: 'quote',
            mandatory: true,
            kind: 'error',
        },
    ],
    caps: [
        {
            code: 'cap.no_needs',
            title: 'потребность не выяснена',
            when: [{ op: 'checkpoint_missed', checkpoint: 'pres.needs' }],
            target: 'total',
            max: 6,
        },
    ],
    verify: { quotes: true },
};

/** Тот же конфиг без проверки вердиктов. */
export const PLAIN_CONFIG = Object.fromEntries(
    Object.entries(VERIFY_CONFIG).filter(([key]) => key !== 'verify'),
);

export function resolvedOf(config: unknown): ResolvedMethodology {
    const parsed = parseMethodology(config);
    if (!parsed.ok) throw new Error(parsed.errors.join('; '));
    return {
        methodology: parsed.value,
        scope: 'portal',
        source: 'table',
        versionTag: `${parsed.value.code}@${parsed.value.version}`,
    };
}

/** Реплики звонка с подписями говорящих. */
export const VERIFY_SEGMENTS: TranscriptSegment[] = [
    {
        startSec: 60,
        endSec: 64,
        speaker: 'manager',
        text: 'Итак, вам важны практика и формы документов.',
    },
    {
        startSec: 65,
        endSec: 69,
        speaker: 'client',
        text: 'Да, практика нам нужна каждый день.',
    },
    {
        startSec: 120,
        endSec: 126,
        speaker: 'manager',
        text: 'Я вам просто пришлю демо-доступ, посмотрите сами.',
    },
    {
        startSec: 127,
        endSec: 129,
        speaker: 'client',
        text: 'Хорошо, посмотрим.',
    },
];

const item = (code: string, status: string, quote: string | null) => ({
    code,
    status,
    quote,
    startSec: null,
    endSec: null,
});

/** Ответ прохода методики. */
export const VERIFY_PASS_ANSWER = {
    checkpoints: [
        item(
            'pres.needs',
            'done',
            'Итак, вам важны практика и формы документов',
        ),
        item('pres.client_wants', 'done', 'Итак, вам важны практика'),
        item('pres.step', 'done', 'Встретимся в четверг в одиннадцать утра'),
        item('pres.price', 'done', null),
        item(
            'pres.demo_swap',
            'done',
            'Я вам просто пришлю демо-доступ, посмотрите сами',
        ),
    ],
    spirals: null,
};

/**
 * Вердикты проверки цитат по утверждению пункта: потребность цитатой не
 * доказана, ошибка — доказана. Пункта нет — модель по нему не отвечает.
 */
const VERIFY_QUOTE_VERDICTS = new Map<string, boolean>([
    ['Выяснил потребность клиента', false],
    ['Подменил совместный просмотр демо-доступом', true],
]);

/**
 * Подставная модель проверки цитат: как настоящая, видит только задание —
 * ключи пунктов и их утверждения (кодов нет) — и отвечает по ключам.
 */
export function answerVerifyQuotes(
    userContent: string,
): Record<string, boolean> {
    const answer: Record<string, boolean> = {};
    for (const [, key, claim] of userContent.matchAll(
        /^ПУНКТ (p\d+)\nУтверждает: (.+)$/gm,
    )) {
        const proves = VERIFY_QUOTE_VERDICTS.get(claim);
        if (proves !== undefined) answer[key] = proves;
    }
    return answer;
}
