/**
 * Итог проверки хвоста куска — хранится вместе с готовым куском в прогрессе
 * (chunk-progress.store): повторный запуск звонка не проверяет и не
 * дораспознаёт хвост второй раз.
 */

/**
 * covered — кусок покрыт до конца; untimed — таймкодов нет, мерить нечем;
 * recovered — хвост дораспознан, текст влит в кусок; silent — повтор не дал
 * текста (считаем тишиной); failed — распознать хвост не удалось; limit —
 * исчерпан предел дополнительных кусков звонка.
 */
export const TAIL_OUTCOMES = [
    'covered',
    'untimed',
    'recovered',
    'silent',
    'failed',
    'limit',
] as const;
export type TailOutcome = (typeof TAIL_OUTCOMES)[number];

/** Исходы, при которых распознаватель отработал хвост (за него платим). */
export const TAIL_RECOGNIZED_OUTCOMES: readonly TailOutcome[] = [
    'recovered',
    'silent',
];

/** Исходы, при которых хвост куска не удалось вернуть (ошибка или предел). */
export const TAIL_UNRECOVERED_OUTCOMES: readonly TailOutcome[] = [
    'failed',
    'limit',
];

/**
 * Исходы, при которых распознаватель не вернул конец куска (потеря была,
 * чем бы ни кончилось дораспознавание).
 */
export const TAIL_LOST_OUTCOMES: readonly TailOutcome[] = [
    ...TAIL_RECOGNIZED_OUTCOMES,
    ...TAIL_UNRECOVERED_OUTCOMES,
];

export interface TailCheck {
    outcome: TailOutcome;
    /** Непокрытый конец куска до дораспознавания, секунд. */
    lostSec: number;
    /** Сколько осталось непокрытым после (0 — меньше порога), секунд. */
    uncoveredSec: number;
    /** Кто распознал хвост (recovered / silent). */
    provider?: string;
    /** Границы дораспознанного куска в записи, секунд. */
    fromSec?: number;
    toSec?: number;
    /** Сколько слов влито в кусок. */
    words?: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const isOutcome = (value: unknown): value is TailOutcome =>
    typeof value === 'string' &&
    (TAIL_OUTCOMES as readonly string[]).includes(value);

const numberOr = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** Итог из прогресса; чужая форма — проверки не было (undefined). */
export function parseTailCheck(value: unknown): TailCheck | undefined {
    if (!isRecord(value) || !isOutcome(value.outcome)) return undefined;
    const check: TailCheck = {
        outcome: value.outcome,
        lostSec: numberOr(value.lostSec) ?? 0,
        uncoveredSec: numberOr(value.uncoveredSec) ?? 0,
    };
    if (typeof value.provider === 'string') check.provider = value.provider;
    const fromSec = numberOr(value.fromSec);
    const toSec = numberOr(value.toSec);
    const words = numberOr(value.words);
    if (fromSec !== undefined) check.fromSec = fromSec;
    if (toSec !== undefined) check.toSec = toSec;
    if (words !== undefined) check.words = words;
    return check;
}
