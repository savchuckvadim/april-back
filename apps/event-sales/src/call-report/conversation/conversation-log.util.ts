/**
 * Одна строка журнала на найденный разговор из нескольких записей: какие
 * записи склеены и сколько это стоило. Чистая функция — формат проверяется
 * тестом.
 */

export interface ConversationLogFacts {
    domain: string;
    /** Номера записей по порядку разговора. */
    transcriptionIds: readonly number[];
    /** Паузы между соседними записями, секунд; null — пауза неизвестна. */
    gapsSec: readonly (number | null)[];
    /** Запросов к модели ушло (с повторами и сорвавшимися). */
    requests: number;
    /** Проверок взято из кэша. */
    cacheHits: number;
}

/** «120 с» или «неизвестна». */
const gapText = (gapSec: number | null): string =>
    gapSec === null ? 'неизвестна' : `${gapSec} с`;

/** Строка журнала по найденному разговору. */
export function formatConversationLog(facts: ConversationLogFacts): string {
    return (
        `Разговор из нескольких записей (${facts.domain}): ` +
        `записи ${facts.transcriptionIds.join(', ')}; ` +
        `паузы ${facts.gapsSec.map(gapText).join(', ')}; ` +
        `проверок у модели ${facts.requests}, из кэша ${facts.cacheHits}`
    );
}
