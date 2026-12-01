import type { TranscriptSpeaker } from '@lib/call-lib';

/**
 * Окна разметки говорящих: длинная расшифровка размечается кусками по
 * SPEAKER_LABELS_WINDOW_LINES строк, у каждого окна — несколько строк
 * контекста до и после (только для понимания). Итог по строке берётся из
 * того окна, где она размечаемая, — подписи строк контекста не берутся.
 *
 * Чистые функции: без DI, Bitrix и Prisma. Номер строки — индекс сегмента.
 */

/** Окно разметки: индексы строк, все концы — не включая. */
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

/**
 * Подписи всех строк по ответам окон (`results[k]` — ответ окна
 * `windows[k]`). Строка берёт подпись только из своего окна; нет её в ответе
 * или ответа нет — unknown.
 */
export function mergeSpeakerLabels(
    total: number,
    windows: readonly SpeakerLabelWindow[],
    results: readonly (ReadonlyMap<number, TranscriptSpeaker> | null)[],
): TranscriptSpeaker[] {
    const labels = Array.from(
        { length: Math.max(0, total) },
        (): TranscriptSpeaker => 'unknown',
    );
    windows.forEach((window, position) => {
        const result = results[position] ?? null;
        for (
            let index = window.from;
            index < Math.min(window.to, labels.length);
            index++
        ) {
            labels[index] = result?.get(index) ?? 'unknown';
        }
    });

    return labels;
}
