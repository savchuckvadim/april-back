import { TRANSCRIPT_SPEAKER_LABELS } from '../types/transcript-segment.types';

/**
 * Запись-заглушка портала: звонок закончился минуту назад, портал ещё
 * обрабатывает запись и вместо разговора отдаёт короткую служебную фразу.
 * Оба распознавателя (Яндекс и VibeCode) читают её как обычную речь —
 * строка получала `done`, классификатор называл её «не разговор о продаже»,
 * и звонок больше не брался (ноябрь 2026, 14 случаев на четырёх порталах).
 *
 * Чистые функции без DI: распознавание, вернувшее только такую фразу,
 * считается сбоем, а не текстом.
 */

/** Служебные фразы портала (в исходном виде — для журнала и сообщений). */
export const PORTAL_STUB_PHRASES = [
    'Пожалуйста подождите завершение обработки',
] as const;

/** Метки говорящих, которые провайдеры дописывают в начало строки. */
const SPEAKER_LABELS = [
    ...Object.values(TRANSCRIPT_SPEAKER_LABELS).filter(Boolean),
    'Оператор',
    'Абонент',
    'Спикер',
    'Speaker',
];

/** Метка времени в начале строки: [мм:сс] или [чч:мм:сс]. */
const TIMECODE_RE = /\[\d{1,3}:\d{2}(?::\d{2})?\]/g;

/** Метка говорящего в начале строки: «Менеджер:», «Спикер 1:». */
const SPEAKER_LABEL_RE = new RegExp(
    `(^|\\n)\\s*(?:${SPEAKER_LABELS.join('|')})(?:\\s*\\d+)?\\s*:`,
    'giu',
);

/** Текст для сравнения: без регистра, знаков препинания, таймкодов и меток. */
export function normalizeForStubCheck(text: string): string {
    return text
        .replace(TIMECODE_RE, ' ')
        .replace(SPEAKER_LABEL_RE, '$1 ')
        .toLowerCase()
        .replace(/ё/g, 'е')
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

const NORMALIZED_STUBS = PORTAL_STUB_PHRASES.map(normalizeForStubCheck);

/**
 * Весь текст — служебная фраза портала (или её повтор). Пустой текст и
 * обычная короткая реплика («алло», «да, слушаю») заглушкой не считаются.
 */
export function isPortalStubTranscript(text: string): boolean {
    const normalized = normalizeForStubCheck(text);
    if (!normalized) return false;
    let rest = normalized;
    for (const phrase of NORMALIZED_STUBS) rest = rest.split(phrase).join(' ');
    return rest.trim() === '';
}
