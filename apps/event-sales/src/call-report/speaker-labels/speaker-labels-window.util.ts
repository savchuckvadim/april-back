import type { TranscriptSpeaker } from '@lib/call-lib';

/**
 * Окна разметки говорящих: длинная расшифровка размечается кусками по
 * SPEAKER_LABELS_WINDOW_LINES строк, у каждого окна — несколько строк
 * контекста до и после (только для понимания). Итог по строке берётся из
 * того окна, где она размечаемая, — подписи строк контекста не берутся.
 *
 * Чистые функции: без DI, Bitrix и Prisma. Номер строки — номер фразы,
 * которую отдали модели.
 */

/** Окно разметки: номера строк, все концы — не включая. */
export interface SpeakerLabelWindow {
    /** Первая строка контекста до окна. */
    contextFrom: number;
    /** Первая размечаемая строка. */
    from: number;
    /** Конец размечаемых строк (не включая). */
    to: number;
    /** Конец контекста после окна (не включая). */
    contextTo: number;
}

/**
 * Окна подряд по `size` строк с `context` строками контекста с каждой
 * стороны (у краёв расшифровки — сколько есть). Пустая расшифровка или
 * неположительный размер окна — окон нет.
 */
export function buildSpeakerLabelWindows(
    total: number,
    size: number,
    context: number,
): SpeakerLabelWindow[] {
    if (total <= 0 || size <= 0) return [];
    const margin = Math.max(0, context);
    const windows: SpeakerLabelWindow[] = [];
    for (let from = 0; from < total; from += size) {
        const to = Math.min(total, from + size);
        windows.push({
            contextFrom: Math.max(0, from - margin),
            from,
            to,
            contextTo: Math.min(total, to + margin),
        });
    }

    return windows;
}

/** Строк, которые окно размечает. */
export const windowSize = (window: SpeakerLabelWindow): number =>
    window.to - window.from;

/**
 * Сколько строк окна модель должна покрыть ответом: не меньше доли
 * `minCoverage` (вверх до целого).
 */
export const requiredAnswers = (
    window: SpeakerLabelWindow,
    minCoverage: number,
): number => Math.ceil(windowSize(window) * minCoverage);

/**
 * Подписи строк окна по порядку из ответа модели (только строки окна);
 * строки без ответа — unknown.
 */
export function windowLabels(
    window: SpeakerLabelWindow,
    answered: ReadonlyMap<number, TranscriptSpeaker>,
): TranscriptSpeaker[] {
    return Array.from(
        { length: windowSize(window) },
        (_, offset) => answered.get(window.from + offset) ?? 'unknown',
    );
}
