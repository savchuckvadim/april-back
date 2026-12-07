import type { CallOperationState } from './call-operation.types';

/**
 * Повторное распознавание звонков из админки: воркер event-sales для каждой
 * строки ставит распознавание заново (запись скачивается и распознаётся
 * ещё раз), дальше — обычный конвейер. Контракт админки и воркера.
 */

/** Сколько строк можно перераспознать за один запрос. */
export const CALL_RETRANSCRIBE_IDS = { min: 1, max: 50 } as const;

/** Номер строки расшифровки — целое число из списка «Статистика AI». */
export const CALL_TRANSCRIPTION_ID_PATTERN = /^\d{1,18}$/;

/** Данные задания повторного распознавания. */
export interface CallRetranscribeJobData {
    operationId: string;
    domain: string;
    transcriptionIds: string[];
    requestedBy?: string;
    /**
     * Только расшифровка: после удачи старые классификация и разбор остаются
     * действующими, новый разбор не запускается, в Битрикс ничего не
     * пишется; на действующий разбор ставится метка «расшифровка заменена»,
     * разбор обновляется переразбором по списку. Нет — как раньше.
     */
    textOnly?: boolean;
}

/** Строка, которую не удалось поставить на повторное распознавание. */
export interface CallRetranscribeSkip {
    transcriptionId: string;
    /** Причина словами, без кодов. */
    reason: string;
}

/**
 * Итог: сколько строк поставлено в очередь на распознавание. Само
 * распознавание идёт потом, обычным путём очереди звонков.
 */
export interface CallRetranscribeResult {
    requested: number;
    queued: number;
    skipped: CallRetranscribeSkip[];
}

export type CallRetranscribeState = CallOperationState<CallRetranscribeResult>;
