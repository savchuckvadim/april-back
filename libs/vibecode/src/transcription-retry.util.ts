/**
 * Повтор запроса распознавания, когда VibeCode занят, — чистые правила.
 *
 * Прод 08.12.2026, 11:06–12:08 МСК: за час 14 отказов 429 «too many
 * concurrent audio uploads on this instance» и 10 «fetch failed». Куски
 * длинных звонков сразу уходили к запасному распознаванию, хотя через
 * несколько секунд VibeCode принял бы тот же файл. Теперь перед уходом к
 * запасному запрос повторяется с короткими паузами (решение владельца
 * 08.12.2026).
 *
 * Повторяем только то, что лечится ожиданием:
 * - 429 — VibeCode ответил «слишком много запросов»;
 * - быстрый сбой сети («fetch failed» раньше
 *   {@link VIBECODE_TRANSCRIPTION_FAST_FAILURE_MS}) — соединение оборвали
 *   сразу.
 * Не повторяем: таймаут и сбой сети после долгого ожидания (повтор стоил бы
 * ещё столько же), 401 / 404 / 413 / 5xx (ожидание их не лечит). Такие
 * ошибки сразу идут наружу — запасной путь выбирает роутер распознавания.
 */

/** Паузы перед повторами по порядку; длина — число повторов. */
export const VIBECODE_TRANSCRIPTION_RETRY_DELAYS_MS: readonly number[] = [
    2_000, 4_000, 8_000,
];

/** Случайная добавка к паузе: параллельные куски не повторяются в один миг. */
export const VIBECODE_TRANSCRIPTION_RETRY_JITTER_MS = 1_000;

/** Сбой сети «быстрый», если попытка длилась меньше. */
export const VIBECODE_TRANSCRIPTION_FAST_FAILURE_MS = 30_000;

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : '';

/** VibeCode ответил 429 — «слишком много запросов». */
export const isTranscriptionBusy = (error: unknown): boolean =>
    /\[429\]/.test(messageOf(error));

/** Сбой сети до ответа сервера: fetch не получил ответа вовсе. */
export const isTranscriptionNetworkFailure = (error: unknown): boolean =>
    /fetch failed/i.test(messageOf(error));

/** Упавшая попытка распознавания: что случилось и сколько это заняло. */
export interface TranscriptionRetryInput {
    error: unknown;
    /** Сколько повторов уже сделано. */
    retriesDone: number;
    /** Сколько длилась упавшая попытка, мс. */
    elapsedMs: number;
    /** Случайное число 0..1 для добавки к паузе; нет — Math.random(). */
    random?: number;
}

/** Пауза перед следующим повтором, мс; повторять не надо — null. */
export function transcriptionRetryDelayMs(
    input: TranscriptionRetryInput,
): number | null {
    const base = VIBECODE_TRANSCRIPTION_RETRY_DELAYS_MS[input.retriesDone];
    if (base === undefined) return null;
    const retryable =
        isTranscriptionBusy(input.error) ||
        (isTranscriptionNetworkFailure(input.error) &&
            input.elapsedMs < VIBECODE_TRANSCRIPTION_FAST_FAILURE_MS);
    if (!retryable) return null;
    const jitter =
        (input.random ?? Math.random()) *
        VIBECODE_TRANSCRIPTION_RETRY_JITTER_MS;
    return base + Math.round(jitter);
}
