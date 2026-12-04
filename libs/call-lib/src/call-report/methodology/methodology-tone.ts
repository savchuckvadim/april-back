import type { CheckpointKind, CheckpointStatus } from './methodology.types';

/**
 * Тон пункта методики для показа (правка ревью 02.12.2026): фронт красит
 * пункт по тону, а не по статусу — у пункта-ошибки «выполнен» значит
 * «ошибка была», и по статусу она вышла бы зелёной. Одно выражение для
 * страницы звонка (пункты и подсветки) и списка разборов. Чистые функции.
 */

/** Тон пункта: good — хорошо для менеджера, bad — плохо, neutral — не судим. */
export const CHECKPOINT_TONES = ['good', 'bad', 'neutral'] as const;
export type CheckpointTone = (typeof CHECKPOINT_TONES)[number];

/**
 * Тон по статусу и виду: «не применимо» и спорный вердикт (проверка
 * вердиктов методики) — neutral; проверка выполнена или ошибки не было —
 * good; проверка пропущена или ошибка была — bad.
 */
export function checkpointToneOf(
    status: CheckpointStatus,
    kind?: CheckpointKind,
    disputed?: boolean,
): CheckpointTone {
    if (status === 'not_applicable' || disputed === true) return 'neutral';
    return (status === 'done') !== (kind === 'error') ? 'good' : 'bad';
}

/**
 * Цитата пункта для показа (04.12.2026): у неустойчивого пункта (ответы
 * попыток голосования разошлись) её нет — она из одной попытки и вердикта
 * не подтверждает. Одно правило для страницы звонка и ленты сделки.
 */
export const shownCheckpointQuote = (checkpoint: {
    quote: string | null;
    unstable?: boolean;
}): string | null => (checkpoint.unstable === true ? null : checkpoint.quote);
