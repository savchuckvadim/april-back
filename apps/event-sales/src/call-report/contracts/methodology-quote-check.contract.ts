import {
    TRANSCRIPT_SPEAKER_LABELS,
    checkpointKindOf,
    checkpointSubjectOf,
    type CheckpointKind,
    type CheckpointSubject,
    type LocatedCheckpointQuote,
    type Methodology,
    type TranscriptSegment,
} from '@lib/call-lib';

/**
 * Проверка цитат пунктов методики моделью (`verify.quotes`, 02.12.2026):
 * треть пунктов «выяснил …» стояла выполненной с цитатой о другом или со
 * словами другой стороны. Отдельный короткий запрос БЕЗ расшифровки: по
 * каждому выполненному пункту с найденной цитатой — что утверждает пункт,
 * чьи слова нужны, сама цитата и реплики до и после неё; вопрос один —
 * доказывает ли цитата пункт сама по себе. Больше QUOTE_CHECK_BATCH_MAX
 * пунктов — несколько запросов. Чистые функции: вызывает модель сервис.
 */

export const QUOTE_CHECK_SCHEMA_NAME = 'call_focus_methodology_quotes';

/** Пунктов в одном запросе проверки — не больше. */
export const QUOTE_CHECK_BATCH_MAX = 25;

/** Реплика рядом с цитатой — не длиннее стольких знаков. */
export const QUOTE_CHECK_CONTEXT_MAX_CHARS = 300;

export const QUOTE_CHECK_PROMPT = `ТВОЯ ЗАДАЧА — ПРОВЕРИТЬ ЦИТАТЫ, КОТОРЫМИ ЗАСЧИТАНЫ ПУНКТЫ МЕТОДИКИ ПРОДАЖ.
Расшифровки разговора у тебя нет. По каждому пункту дано: что утверждает
пункт, чьи слова нужны, вид пункта, цитата и реплики до и после неё — только
чтобы понять, о чём речь и кто говорит.

Вопрос по каждому пункту один: доказывает ли ЭТА ЦИТАТА САМА ПО СЕБЕ то, что
утверждает пункт? У пункта-ошибки — что ошибка была.
- proves: true — да: из цитаты прямо видно, что пункт выполнен, и это слова
  той стороны, чьи слова нужны.
- proves: false — нет, если:
  - цитата о другом, не о том, что утверждает пункт;
  - это слова другой стороны: нужны слова менеджера, а говорит клиент, или
    наоборот (у пункта, где годятся слова любой стороны, это не причина);
  - это только вопрос, а пункт требует ответа или результата («выяснил»,
    «узнал», «договорился»);
  - чтобы засчитать пункт, приходится додумывать или опираться на реплики
    рядом, а не на саму цитату.
Сомневаешься — false.

Ответ — по одной записи на каждый пункт из списка: code — код пункта,
proves — true или false.`;

/** Пункт в запросе проверки. */
export interface QuoteCheckItem {
    code: string;
    /** Что утверждает пункт: формулировка и подсказка. */
    claim: string;
    /**
     * Чьи слова нужны; null — любой стороны: у пункта-факта (evidence:
     * fact) цитата лишь по возможности и может быть словами другой стороны.
     */
    subject: CheckpointSubject | null;
    kind: CheckpointKind;
    quote: string;
    /** Реплика перед цитатой; null — цитата в начале разговора. */
    before: string | null;
    /** Реплика после цитаты; null — цитата в конце разговора. */
    after: string | null;
}

/** Один запрос проверки. */
export interface QuoteCheckRequest {
    /** Коды пунктов запроса по порядку. */
    codes: string[];
    prompt: string;
    userContent: string;
    schema: Record<string, unknown>;
}

const SUBJECT_TITLES: Readonly<Record<CheckpointSubject, string>> = {
    manager: 'менеджера',
    client: 'клиента',
};

/** Пункт-факт: цитата лишь подтверждает факт разговора. */
const ANY_SUBJECT_TITLE = 'любой стороны (факт разговора)';

const KIND_TITLES: Readonly<Record<CheckpointKind, string>> = {
    check: 'проверка — менеджер это сделал',
    error: 'ошибка менеджера — ошибка была',
};

/** Реплика как в расшифровке: «Говорящий: текст», длинная — обрезана к цитате. */
function lineOf(
    segment: TranscriptSegment | undefined,
    side: 'before' | 'after',
): string | null {
    const text = segment?.text.trim() ?? '';
    if (segment === undefined || text === '') return null;
    const cut =
        text.length <= QUOTE_CHECK_CONTEXT_MAX_CHARS
            ? text
            : side === 'before'
              ? `…${text.slice(-QUOTE_CHECK_CONTEXT_MAX_CHARS)}`
              : `${text.slice(0, QUOTE_CHECK_CONTEXT_MAX_CHARS)}…`;
    const label = TRANSCRIPT_SPEAKER_LABELS[segment.speaker];
    return label ? `${label}: ${cut}` : cut;
}

/** Пункты для проверки: конфиг пункта и реплики вокруг найденной цитаты. */
export function quoteCheckItemsOf(
    methodology: Pick<Methodology, 'checkpoints'>,
    located: readonly LocatedCheckpointQuote[],
    segments: readonly TranscriptSegment[],
): QuoteCheckItem[] {
    const configs = new Map(
        methodology.checkpoints.map(checkpoint => [
            checkpoint.code,
            checkpoint,
        ]),
    );
    return located.flatMap((item): QuoteCheckItem[] => {
        const config = configs.get(item.code);
        if (config === undefined || item.positions.length === 0) return [];
        const first = item.positions[0];
        const last = item.positions[item.positions.length - 1];
        return [
            {
                code: item.code,
                claim: config.hint
                    ? `${config.title} (${config.hint})`
                    : config.title,
                subject:
                    config.evidence === 'quote'
                        ? checkpointSubjectOf(config)
                        : null,
                kind: checkpointKindOf(config),
                quote: item.quote,
                before: lineOf(segments[first - 1], 'before'),
                after: lineOf(segments[last + 1], 'after'),
            },
        ];
    });
}

/** Пункт в задании модели. */
function renderItem(item: QuoteCheckItem): string {
    return [
        `ПУНКТ ${item.code}`,
        `Утверждает: ${item.claim}`,
        `Вид: ${KIND_TITLES[item.kind]}`,
        `Чьи слова нужны: ${item.subject === null ? ANY_SUBJECT_TITLE : SUBJECT_TITLES[item.subject]}`,
        `Реплика до: ${item.before ?? '—'}`,
        `Цитата: «${item.quote}»`,
        `Реплика после: ${item.after ?? '—'}`,
    ].join('\n');
}

/** Пользовательская часть запроса: пункты по порядку. */
export function renderQuoteCheckItems(
    items: readonly QuoteCheckItem[],
): string {
    return `ПУНКТЫ ДЛЯ ПРОВЕРКИ:\n\n${items.map(renderItem).join('\n\n')}`;
}

/** Схема ответа: запись на пункт — код из списка и доказывает ли цитата. */
export function buildQuoteCheckSchema(
    codes: readonly string[],
): Record<string, unknown> {
    return {
        type: 'object',
        properties: {
            checkpoints: {
                type: 'array',
                items: {
                    type: 'object',
                    properties: {
                        code: { type: 'string', enum: [...codes] },
                        proves: { type: 'boolean' },
                    },
                    required: ['code', 'proves'],
                    additionalProperties: false,
                },
            },
        },
        required: ['checkpoints'],
        additionalProperties: false,
    };
}

/** Запросы проверки: пункты по порядку, не больше QUOTE_CHECK_BATCH_MAX в запросе. */
export function buildQuoteCheckRequests(
    items: readonly QuoteCheckItem[],
): QuoteCheckRequest[] {
    const requests: QuoteCheckRequest[] = [];
    for (let from = 0; from < items.length; from += QUOTE_CHECK_BATCH_MAX) {
        const batch = items.slice(from, from + QUOTE_CHECK_BATCH_MAX);
        const codes = batch.map(item => item.code);
        requests.push({
            codes,
            prompt: QUOTE_CHECK_PROMPT,
            userContent: renderQuoteCheckItems(batch),
            schema: buildQuoteCheckSchema(codes),
        });
    }
    return requests;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Ответ модели → код пункта → доказывает ли цитата. Чужие коды и записи
 * без булева proves отбрасываются, повтор кода — первое вхождение; пункта
 * нет в ответе — его нет и в итоге (не спорный). Ответ не объект или без
 * списка — null: запрос не удался.
 */
export function parseQuoteCheck(
    result: unknown,
    codes: readonly string[],
): Map<string, boolean> | null {
    if (!isRecord(result) || !Array.isArray(result.checkpoints)) return null;
    const answers = new Map<string, boolean>();
    for (const item of result.checkpoints) {
        if (!isRecord(item) || typeof item.proves !== 'boolean') continue;
        const code = typeof item.code === 'string' ? item.code : '';
        if (!codes.includes(code) || answers.has(code)) continue;
        answers.set(code, item.proves);
    }
    return answers;
}
