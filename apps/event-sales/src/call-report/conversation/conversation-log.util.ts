import type { CallContinuationAnswer } from '../contracts/call-continuation.contract';

/**
 * Строки журнала склейки записей: одна на найденный разговор (какие записи
 * склеены и сколько это стоило), одна на проверку пары, которая записи не
 * склеила или нашла их в разных карточках CRM, одна на теневую проверку и
 * одна на расход проверок, которые склейкой не кончились. Пояснение модели в
 * журнал не пишется: в нём бывают имена, компании и реплики. Чистые функции —
 * формат проверяется тестом.
 */

/** Начало каждой строки журнала склейки. */
const PREFIX = 'Разговор из нескольких записей';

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
        `${PREFIX} (${facts.domain}): ` +
        `записи ${facts.transcriptionIds.join(', ')}; ` +
        `паузы ${facts.gapsSec.map(gapText).join(', ')}; ` +
        `проверок у модели ${facts.requests}, из кэша ${facts.cacheHits}`
    );
}

/** Сущности CRM первой и второй записи пары, если они разные. */
export interface ConversationPairEntities {
    previous: string;
    next: string;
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
    /** Записи в разных карточках CRM — их сущности; одна карточка — null. */
    otherEntity: ConversationPairEntities | null;
}

/** «ответ «нет», уверенность high» или «проверка не удалась (сбой модели)». */
function answerText(answer: CallContinuationAnswer | null): string {
    if (answer === null) return 'проверка не удалась (сбой модели)';

    return `ответ «${answer.continuation ? 'да' : 'нет'}», уверенность ${answer.confidence ?? 'не указана'}`;
}

/** «записей 1 и 2 (из кэша)». */
const pairText = (
    facts: Pick<ConversationPairCheckFacts, 'previousId' | 'nextId' | 'cached'>,
): string =>
    `записей ${facts.previousId} и ${facts.nextId}${facts.cached ? ' (из кэша)' : ''}`;

/** «; разные карточки CRM (deal:9001 и contact:55)». */
const entitiesText = (entities: ConversationPairEntities | null): string =>
    entities === null
        ? ''
        : `; разные карточки CRM (${entities.previous} и ${entities.next})`;

/**
 * Строка журнала по проверке пары: номера записей, ответ модели и
 * уверенность, склеиваем ли, и пометка, если записи в разных карточках CRM.
 */
export function formatPairCheckLog(facts: ConversationPairCheckFacts): string {
    const decision = facts.glued
        ? 'записи склеиваются'
        : 'записи считаются отдельными разговорами';

    return (
        `${PREFIX} (${facts.domain}), проверка ${pairText(facts)}: ` +
        `${answerText(facts.answer)} — ${decision}${entitiesText(facts.otherEntity)}`
    );
}

/**
 * Строка журнала по теневой проверке пары записей разных карточек: что
 * ответила модель и была бы склейка; записи при этом не склеиваются.
 */
export function formatShadowCheckLog(
    facts: Omit<ConversationPairCheckFacts, 'otherEntity'> & {
        otherEntity: ConversationPairEntities;
    },
): string {
    return (
        `${PREFIX} (${facts.domain}), теневая проверка ${pairText(facts)}` +
        `${entitiesText(facts.otherEntity)}: ${answerText(facts.answer)} — ` +
        `была бы склейка: ${facts.glued ? 'да' : 'нет'}; записи не склеиваются`
    );
}

/**
 * Чей расход в строке: `miss` — проверки, после которых склейки нет;
 * `shadow` — теневые проверки (в расход разбора не входят никогда).
 */
export const CONVERSATION_SPEND_KINDS = ['miss', 'shadow'] as const;
export type ConversationSpendKind = (typeof CONVERSATION_SPEND_KINDS)[number];

/** Расход проверок, который не попадает в разбор. */
export interface ConversationSpendFacts {
    domain: string;
    transcriptionId: number;
    kind: ConversationSpendKind;
    requests: number;
    cacheHits: number;
    /** Токенов в ответах модели; поставщик не сообщил — не в счёт. */
    tokens: number;
}

/** Что за проверки в строке расхода. */
const SPEND_TITLES: Readonly<Record<ConversationSpendKind, string>> = {
    miss: 'склейки нет',
    shadow: 'теневые проверки, в расход разбора не входят',
};

/** Строка журнала: расход проверок вне разбора — сколько их и во что обошлись. */
export function formatConversationSpendLog(
    facts: ConversationSpendFacts,
): string {
    return (
        `${PREFIX} (${facts.domain}), запись ${facts.transcriptionId}: ${SPEND_TITLES[facts.kind]}; ` +
        `проверок у модели ${facts.requests}, из кэша ${facts.cacheHits}, токенов ${facts.tokens}`
    );
}
