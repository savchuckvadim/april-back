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
Обе записи — звонки одного и того же менеджера по продажам по одной и той же
сделке, вторая началась вскоре после конца первой. Часто это один разговор:
связь оборвалась, и кто-то перезвонил. Но бывает и иначе: первый разговор
закончился как положено, а второй — новый звонок по другому поводу, звонок
другому человеку в той же компании или недозвон.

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
 * между ними.
 */
export function buildCallContinuationUserContent(
    input: CallContinuationInput,
): string {
    const tail = tailByLines(input.previousText, CONVERSATION_CHECK_EDGE_CHARS);
    const head = headByLines(input.nextText, CONVERSATION_CHECK_EDGE_CHARS);

    return `КОНЕЦ ПЕРВОЙ ЗАПИСИ:\n${tail}\n\n${secondRecordHeading(input.gapSec)}\n${head}`;
}

/** Итог проверки: продолжение ли вторая запись и почему. */
export interface CallContinuationVerdict {
    /** true — только если модель ответила «продолжение» с уверенностью high. */
    continuation: boolean;
    reason: string;
}

/**
 * Ответ модели → итог проверки. Не объект или continuation не boolean —
 * null (запрос не удался). Склеивать можно только при continuation true И
 * confidence high; всё остальное — отдельные разговоры.
 */
export function parseCallContinuationResponse(
    raw: unknown,
): CallContinuationVerdict | null {
    if (!isRecord(raw) || typeof raw.continuation !== 'boolean') return null;

    return {
        continuation: raw.continuation && raw.confidence === CONFIDENT,
        reason: clipText(raw.reason, CONVERSATION_REASON_MAX_CHARS),
    };
}
