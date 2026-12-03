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
 *
 * Пункт в задании и в ответе — ключ p1, p2, … по порядку пунктов запроса;
 * код пункта модели не показывается, ключ → код держит запрос (порядок
 * codes). Ответ — объект с обязательным булевым полем на каждый пункт
 * (03.12.2026): прежний список записей модель чаще всего возвращала пустым
 * — схеме он соответствовал, и проверки по факту не было.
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

Ответ — объект: ключ — пункт из списка (p1, p2, … как в строке «ПУНКТ»),
значение — proves этого пункта, true или false. Ответить нужно по каждому
пункту списка: пропуск пункта или пустой ответ — ошибка.`;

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

/**
 * Первая строка задания повторного запроса: без неё повтор был бы копией
 * первого запроса, и при температуре 0 модель вернула бы то же самое.
 */
export const QUOTE_CHECK_RETRY_NOTE =
    'ПОВТОРНЫЙ ЗАПРОС: в прошлом ответе не было значений по пунктам ниже. Ответь по каждому ключу из списка — true или false, пустой ответ не годится.';

/** Один запрос проверки. */
export interface QuoteCheckRequest {
    /** Пункты запроса по порядку — из них собирается повтор по пропущенным. */
    items: QuoteCheckItem[];
    /** Коды пунктов по порядку: ключ p1 — codes[0], p2 — codes[1], … */
    codes: string[];
    /** Повтор по пропущенным пунктам: своё задание и своя подпись сбоя. */
    retry: boolean;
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

/** Ключ пункта в задании и в ответе: p1 — первый пункт запроса. */
export const quoteCheckKeyOf = (index: number): string => `p${index + 1}`;

/** Ключи пунктов запроса по порядку: p1 … pN. */
const keysOf = (count: number): string[] =>
    Array.from({ length: count }, (_, index) => quoteCheckKeyOf(index));

/** Пункт в задании модели — под своим ключом, без кода. */
function renderItem(item: QuoteCheckItem, key: string): string {
    return [
        `ПУНКТ ${key}`,
        `Утверждает: ${item.claim}`,
        `Вид: ${KIND_TITLES[item.kind]}`,
        `Чьи слова нужны: ${item.subject === null ? ANY_SUBJECT_TITLE : SUBJECT_TITLES[item.subject]}`,
        `Реплика до: ${item.before ?? '—'}`,
        `Цитата: «${item.quote}»`,
        `Реплика после: ${item.after ?? '—'}`,
    ].join('\n');
}

/** Пользовательская часть запроса: пункты по порядку под ключами p1, p2, … */
export function renderQuoteCheckItems(
    items: readonly QuoteCheckItem[],
): string {
    const blocks = items.map((item, index) =>
        renderItem(item, quoteCheckKeyOf(index)),
    );
    return `ПУНКТЫ ДЛЯ ПРОВЕРКИ:\n\n${blocks.join('\n\n')}`;
}

/**
 * Схема ответа: обязательное булево поле на каждый пункт запроса (p1 … pN)
 * — доказывает ли цитата; других полей нет. Пустой ответ ей не соответствует.
 */
export function buildQuoteCheckSchema(count: number): Record<string, unknown> {
    const keys = keysOf(count);
    const properties: Record<string, { type: 'boolean' }> = Object.fromEntries(
        keys.map(key => [key, { type: 'boolean' }] as const),
    );
    return {
        type: 'object',
        properties,
        required: keys,
        additionalProperties: false,
    };
}

/** Один запрос по пунктам (не больше QUOTE_CHECK_BATCH_MAX): ключи с p1. */
export function buildQuoteCheckRequest(
    items: readonly QuoteCheckItem[],
): QuoteCheckRequest {
    return {
        items: [...items],
        codes: items.map(item => item.code),
        retry: false,
        prompt: QUOTE_CHECK_PROMPT,
        userContent: renderQuoteCheckItems(items),
        schema: buildQuoteCheckSchema(items.length),
    };
}

/** Запросы проверки: пункты по порядку, не больше QUOTE_CHECK_BATCH_MAX в запросе. */
export function buildQuoteCheckRequests(
    items: readonly QuoteCheckItem[],
): QuoteCheckRequest[] {
    const requests: QuoteCheckRequest[] = [];
    for (let from = 0; from < items.length; from += QUOTE_CHECK_BATCH_MAX) {
        requests.push(
            buildQuoteCheckRequest(
                items.slice(from, from + QUOTE_CHECK_BATCH_MAX),
            ),
        );
    }
    return requests;
}

/**
 * Повтор по пунктам запроса, на которые ответа ещё нет: свой запрос, ключи
 * снова с p1, задание начинается с QUOTE_CHECK_RETRY_NOTE — даже по всем
 * пунктам повтор не копия первого запроса. Ответ есть по всем — null.
 */
export function quoteCheckRetryOf(
    request: QuoteCheckRequest,
    answers: ReadonlyMap<string, boolean>,
): QuoteCheckRequest | null {
    const missing = request.items.filter(item => !answers.has(item.code));
    if (missing.length === 0) return null;
    const retry = buildQuoteCheckRequest(missing);
    return {
        ...retry,
        retry: true,
        userContent: `${QUOTE_CHECK_RETRY_NOTE}\n\n${retry.userContent}`,
    };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Ответ модели → код пункта → доказывает ли цитата: ключ p1 — codes[0] и
 * т. д. Ключа нет или значение не булево — пункта нет в итоге (без ответа,
 * не спорный); чужие ключи не читаются. Ответ не объект — null: не разобран.
 */
export function parseQuoteCheck(
    result: unknown,
    codes: readonly string[],
): Map<string, boolean> | null {
    if (!isRecord(result)) return null;
    const answers = new Map<string, boolean>();
    codes.forEach((code, index) => {
        const proves = result[quoteCheckKeyOf(index)];
        if (typeof proves === 'boolean') answers.set(code, proves);
    });
    return answers;
}
