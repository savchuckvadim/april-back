import { conversationGapMinutes } from '@lib/call-lib';
import {
    CONVERSATION_CHECK_EDGE_CHARS,
    CONVERSATION_REASON_MAX_CHARS,
} from '../conversation/conversation.const';
import {
    headByLines,
    tailByLines,
} from '../conversation/conversation-excerpt.util';
import { clipText, isRecord } from '../long-call/long-call-parse.util';

/**
 * Контракт задания «это продолжение?» (этап «склейка записей»): если связь
 * оборвалась и менеджер перезвонил, в базе две записи одного разговора.
 * По паре соседних записей модель отвечает, продолжает ли вторая запись тот
 * же разговор; склеивается только уверенное «да».
 *
 * Чистые константы и функции без DI.
 */

/** Имя роли (схемы) вызова — оно же в журнале шлюза. */
export const CALL_CONTINUATION_SCHEMA_NAME = 'call_continuation_check';

/** Уверенность модели: high — видно из текста, low — судить не по чему. */
export const CALL_CONTINUATION_CONFIDENCES = ['high', 'low'] as const;
export type CallContinuationConfidence =
    (typeof CALL_CONTINUATION_CONFIDENCES)[number];

/** Только эта уверенность позволяет склеить записи. */
const CONFIDENT: CallContinuationConfidence = 'high';

/** Строгая схема ответа: все поля обязательны. */
export const CALL_CONTINUATION_SCHEMA = {
    type: 'object',
    properties: {
        continuation: { type: 'boolean' },
        confidence: {
            type: 'string',
            enum: [...CALL_CONTINUATION_CONFIDENCES],
        },
        reason: { type: 'string' },
    },
    required: ['continuation', 'confidence', 'reason'],
    additionalProperties: false,
} as const;

/** Задание (system); вход (user) — buildCallContinuationUserContent. */
export const CALL_CONTINUATION_PROMPT = `Ты проверяешь, являются ли две записи телефонных звонков одним разговором.
Обе записи — звонки одного и того же менеджера по продажам, вторая началась
вскоре после конца первой. Часто это один разговор: связь оборвалась или
что-то не заработало, и кто-то перезвонил. Но бывает и иначе: первый
разговор закончился как положено, а второй — новый звонок по другому поводу,
звонок другому человеку или другому клиенту, или недозвон.

Перед тобой конец первой записи и начало второй. Реши, продолжает ли вторая
запись тот же разговор.

Признаки продолжения: первая запись обрывается на полуслове или без прощания;
во второй звучит «связь прервалась», «что-то сорвалось», «на чём мы
остановились», «продолжим»; во второй продолжают ту же тему без нового
знакомства и без нового повода; тот же собеседник.

Признаки отдельного разговора: первый разговор завершён по существу —
стороны обо всём договорились и попрощались; во второй менеджер заново
представляется и называет повод звонка; во второй другая тема; отвечает
другой человек, и разговор начинается сначала; вторая запись —
автоответчик, гудки или «перезвоните позже».

Исключение — перезвон после технического сбоя: первая запись кончилась тем,
что разговор прервали из-за технической проблемы (не видно экрана, пропал
звук, сорвалась демонстрация, не открывается доступ, плохая связь) и
договорились сразу перезвонить, через несколько минут, а вторая запись —
этот перезвон тому же собеседнику по той же теме. Тогда это продолжение,
хотя в первой стороны попрощались, а во второй поздоровались и менеджер
представился заново. Договорённость созвониться позже по другой причине
(«я на совещании, наберите через 15 минут», «перезвоните после обеда») —
не исключение: это отдельный разговор.

Если во входе сказано, что записи привязаны к разным карточкам CRM, отвечай
true только при явных признаках в тексте, что во второй записи тот же
собеседник и тот же разговор: то же имя или та же компания, продолжение той
же демонстрации или того же вопроса. Без таких признаков — false.

Верни:
- continuation — true, если вторая запись продолжает тот же разговор; иначе
  false.
- confidence — high, если это видно из текста; low, если судить не по чему
  или признаки противоречат друг другу.
- reason — одной фразой, по какому признаку ты так решил.

Правило: сомневаешься — confidence low. Склеивать разговоры по догадке нельзя.`;

/** Что нужно знать о паре записей, чтобы спросить модель. */
export interface CallContinuationInput {
    /** Расшифровка первой (более ранней) записи целиком. */
    previousText: string;
    /** Расшифровка второй записи целиком. */
    nextText: string;
    /** Пауза между концом первой записи и началом второй, секунд; null — неизвестна. */
    gapSec: number | null;
    /**
     * Записи привязаны к разным карточкам CRM — подписи карточек («сделка
     * «ООО Ромашка»», «контакт»); одна карточка — поля нет.
     */
    cards?: CallContinuationCards | null;
}

/** Подписи разных карточек CRM первой и второй записи. */
export interface CallContinuationCards {
    previous: string;
    next: string;
}

/** Строка входа о разных карточках CRM; одна карточка — пусто. */
function cardsHeading(cards: CallContinuationCards | null | undefined): string {
    return cards
        ? `ЗАПИСИ ПРИВЯЗАНЫ К РАЗНЫМ КАРТОЧКАМ CRM: первая — ${cards.previous}, вторая — ${cards.next}.\n\n`
        : '';
}

/** Строка о паузе перед началом второй записи: минуты вверх. */
function secondRecordHeading(gapSec: number | null): string {
    const minutes = conversationGapMinutes(gapSec);
    if (minutes === null) {
        return 'ВТОРАЯ ЗАПИСЬ — СЛЕДУЮЩАЯ ПОСЛЕ ПЕРВОЙ. НАЧАЛО ВТОРОЙ ЗАПИСИ:';
    }
    const pause =
        minutes === 0 ? 'МЕНЬШЕ ЧЕМ ЧЕРЕЗ МИНУТУ' : `ЧЕРЕЗ ${minutes} МИН`;

    return `ВТОРАЯ ЗАПИСЬ НАЧАЛАСЬ ${pause} ПОСЛЕ КОНЦА ПЕРВОЙ. НАЧАЛО ВТОРОЙ ЗАПИСИ:`;
}

/**
 * Вход модели (user): конец первой записи и начало второй — целыми строками,
 * не больше CONVERSATION_CHECK_EDGE_CHARS знаков с каждой стороны, и пауза
 * между ними; записи разных карточек CRM — сначала строка о карточках.
 */
export function buildCallContinuationUserContent(
    input: CallContinuationInput,
): string {
    const tail = tailByLines(input.previousText, CONVERSATION_CHECK_EDGE_CHARS);
    const head = headByLines(input.nextText, CONVERSATION_CHECK_EDGE_CHARS);

    return `${cardsHeading(input.cards)}КОНЕЦ ПЕРВОЙ ЗАПИСИ:\n${tail}\n\n${secondRecordHeading(input.gapSec)}\n${head}`;
}

/** Итог проверки: продолжение ли вторая запись и почему. */
export interface CallContinuationVerdict {
    /** true — только если модель ответила «продолжение» с уверенностью high. */
    continuation: boolean;
    reason: string;
}

/** Ответ модели как он есть — для журнала: что ответила, насколько уверена, почему. */
export interface CallContinuationAnswer {
    /** Что ответила модель (до правила уверенности). */
    continuation: boolean;
    /** Уверенность; не из списка или нет — null. */
    confidence: CallContinuationConfidence | null;
    /** Пояснение модели, обрезанное до CONVERSATION_REASON_MAX_CHARS. */
    reason: string;
}

/**
 * Ответ модели → ответ как он есть. Не объект или continuation не boolean —
 * null (запрос не удался).
 */
export function readCallContinuationAnswer(
    raw: unknown,
): CallContinuationAnswer | null {
    if (!isRecord(raw) || typeof raw.continuation !== 'boolean') return null;
    const confidence = CALL_CONTINUATION_CONFIDENCES.find(
        item => item === raw.confidence,
    );

    return {
        continuation: raw.continuation,
        confidence: confidence ?? null,
        reason: clipText(raw.reason, CONVERSATION_REASON_MAX_CHARS),
    };
}

/** Склеивать можно только при continuation true И confidence high. */
export const isConfidentContinuation = (
    answer: CallContinuationAnswer,
): boolean => answer.continuation && answer.confidence === CONFIDENT;

/**
 * Ответ модели → итог проверки. Не объект или continuation не boolean —
 * null (запрос не удался). Склеивать можно только при continuation true И
 * confidence high; всё остальное — отдельные разговоры.
 */
export function parseCallContinuationResponse(
    raw: unknown,
): CallContinuationVerdict | null {
    const answer = readCallContinuationAnswer(raw);

    return answer === null
        ? null
        : {
              continuation: isConfidentContinuation(answer),
              reason: answer.reason,
          };
}
