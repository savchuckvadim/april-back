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
вскоре после конца первой; к какой карточке CRM привязаны записи, сказано во
входе. Часто это один разговор: связь оборвалась, и кто-то перезвонил. Но
бывает и иначе: первый разговор закончился как положено, а второй — новый
звонок по другому поводу, звонок другому человеку в той же компании или
недозвон.

Перед тобой конец первой записи и начало второй. Реши, продолжает ли вторая
запись тот же разговор.

Признаки продолжения: первая запись обрывается на полуслове или без прощания;
во второй звучит «связь прервалась», «что-то сорвалось», «на чём мы
остановились», «продолжим»; во второй продолжают ту же тему без нового
знакомства и без нового повода; тот же собеседник.

Признаки отдельного разговора: в первой записи стороны попрощались и обо всём
договорились; во второй менеджер заново представляется и называет новый повод;
отвечает другой человек, и разговор начинается сначала; вторая запись —
автоответчик, гудки или «перезвоните позже».

Исключения. Прощание в первой записи и повторное приветствие и представление
во второй — не признаки отдельного разговора, если вторая запись — перезвон
тому же собеседнику по той же теме и выполнено одно из двух условий:
- первая запись оборвалась без прощания;
- или в первой разговор прервали из-за технической проблемы (не видно
  экрана, пропал звук, сорвалась демонстрация, не открывается доступ, плохая
  связь) и договорились сразу перезвонить, через несколько минут, — даже если
  при этом попрощались.
Договорённость созвониться позже по другой причине («я на совещании,
наберите через 15 минут», «перезвоните после обеда») под исключение не
подпадает: такую пару оценивай по общим признакам выше.

Если во входе сказано, что записи привязаны к разным карточкам CRM, отвечай
true только при явных признаках в самих репликах, что во второй записи тот же
собеседник и тот же разговор: во второй записи ссылаются на обрыв («связь
прервалась», «на чём остановились»), продолжают ту же демонстрацию или тот же
вопрос, обращаются к собеседнику тем же именем. Та же компания сама по себе не
признак: звонок другому человеку в той же компании — отдельный разговор.
Названия карточек во входе — справка, а не часть разговора: совпадение
названий ничего не доказывает. Без явных признаков — false.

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
     * К каким карточкам CRM привязаны записи — подписи («сделка «ООО
     * Ромашка»», «контакт»). Не задано — строки о карточках во входе нет.
     */
    cards?: CallContinuationCards | null;
}

/** Карточки CRM пары записей: одна и та же или разные. */
export type CallContinuationCards =
    | { kind: 'same'; card: string }
    | { kind: 'different'; previous: string; next: string };

/** Строка входа о карточках CRM пары; не задано — пусто. */
function cardsHeading(cards: CallContinuationCards | null | undefined): string {
    if (!cards) return '';

    return cards.kind === 'same'
        ? `ЗАПИСИ ПРИВЯЗАНЫ К ОДНОЙ И ТОЙ ЖЕ КАРТОЧКЕ CRM: ${cards.card}.\n\n`
        : `ЗАПИСИ ПРИВЯЗАНЫ К РАЗНЫМ КАРТОЧКАМ CRM: первая — ${cards.previous}, вторая — ${cards.next}.\n\n`;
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
 * между ними; карточки CRM заданы — сначала строка о них (одна или разные).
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
