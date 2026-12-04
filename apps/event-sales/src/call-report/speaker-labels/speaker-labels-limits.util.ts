import {
    SPEAKER_LABELS_MAX_ATTEMPTS,
    SPEAKER_LABELS_MAX_WINDOWS,
    SPEAKER_LABELS_RETRY_RESERVE,
    SPEAKER_LABELS_WINDOW_DEADLINE_MS,
} from './speaker-labels.const';

/**
 * Пределы прохода разметки говорящих по числу окон. Окна идут подряд, и
 * срок, и запас запросов растут с числом окон: срок — запас окна × окна
 * (общий на все окна), запросы — окна + повторы (по повтору на окно, но не
 * больше запаса повторов). Окон больше предела — проход к модели не идёт.
 *
 * Чистые функции: без DI, Bitrix и Prisma.
 */

/** Правила пределов; по умолчанию — константы, в тестах — свои. */
export interface SpeakerLabelsBudget {
    /** Окон больше — разметка не начинается. */
    maxWindows: number;
    /** Срок на одно окно, мс. */
    windowDeadlineMs: number;
    /** Повторов на расшифровку, не больше. */
    retryReserve: number;
}

export const DEFAULT_SPEAKER_LABELS_BUDGET: SpeakerLabelsBudget = {
    maxWindows: SPEAKER_LABELS_MAX_WINDOWS,
    windowDeadlineMs: SPEAKER_LABELS_WINDOW_DEADLINE_MS,
    retryReserve: SPEAKER_LABELS_RETRY_RESERVE,
};

/** Пределы одного прохода. */
export interface SpeakerLabelsLimits {
    /** Запросов к модели, не больше, считая повторы. */
    maxRequests: number;
    /** Срок всего прохода, мс, — общий на все окна. */
    deadlineMs: number;
}

/** Проход к модели не пошёл (окон больше предела): ни запросов, ни срока. */
export const NO_SPEAKER_LABELS_LIMITS: SpeakerLabelsLimits = {
    maxRequests: 0,
    deadlineMs: 0,
};

/**
 * Пределы прохода из `windows` окон; окон больше `budget.maxWindows` —
 * пределы как у `maxWindows` (верхний предел).
 */
export function speakerLabelsLimitsFor(
    windows: number,
    budget: SpeakerLabelsBudget = DEFAULT_SPEAKER_LABELS_BUDGET,
): SpeakerLabelsLimits {
    const counted = Math.min(Math.max(0, windows), budget.maxWindows);
    const retries = Math.min(
        counted * (SPEAKER_LABELS_MAX_ATTEMPTS - 1),
        budget.retryReserve,
    );

    return {
        maxRequests: counted + retries,
        deadlineMs: counted * budget.windowDeadlineMs,
    };
}
