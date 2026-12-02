import type { CallContinuationAnswer } from '../contracts/call-continuation.contract';

/**
 * Строки журнала склейки записей: одна на найденный разговор (какие записи
 * склеены и сколько это стоило) и одна на проверку пары, которая записи не
 * склеила или нашла их по ослабленному ключу (разные сущности CRM). Чистые
 * функции — формат проверяется тестом.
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

/** Что известно о проверке одной пары записей «вторая продолжает первую?». */
export interface ConversationPairCheckFacts {
    domain: string;
    previousId: number;
    nextId: number;
    /** Ответ модели; null — проверка не удалась (сбой модели или ответ не разобрался). */
    answer: CallContinuationAnswer | null;
    /** Пару склеиваем (уверенное «да»). */
    glued: boolean;
    /** Ответ взят из кэша. */
    cached: boolean;
    /**
     * Сущности CRM первой и второй записи, если они разные (кандидат найден
     * по ослабленному ключу); одна сущность — null.
     */
    otherEntity: { previous: string; next: string } | null;
}

/** «ответ «нет», уверенность high: причина» или «проверка не удалась». */
function answerText(answer: CallContinuationAnswer | null): string {
    if (answer === null) return 'проверка не удалась (сбой модели)';
    const reason = answer.reason === '' ? '' : `: ${answer.reason}`;

    return `ответ «${answer.continuation ? 'да' : 'нет'}», уверенность ${answer.confidence ?? 'не указана'}${reason}`;
}

/**
 * Строка журнала по проверке пары: номера записей, ответ модели, уверенность
 * и её пояснение (без текста разговора), склеиваем ли, и пометка, если
 * записи привязаны к разным сущностям CRM.
 */
export function formatPairCheckLog(facts: ConversationPairCheckFacts): string {
    const source = facts.cached ? ' (из кэша)' : '';
    const decision = facts.glued
        ? 'записи склеиваются'
        : 'записи считаются отдельными разговорами';
    const entity =
        facts.otherEntity === null
            ? ''
            : `; кандидат по ослабленному ключу — разные сущности CRM (${facts.otherEntity.previous} и ${facts.otherEntity.next})`;

    return (
        `Разговор из нескольких записей (${facts.domain}), ` +
        `проверка записей ${facts.previousId} и ${facts.nextId}${source}: ` +
        `${answerText(facts.answer)} — ${decision}${entity}`
    );
}
