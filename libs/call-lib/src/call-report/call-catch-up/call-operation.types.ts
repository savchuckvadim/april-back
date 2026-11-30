/**
 * Операции админки над звонками портала — догон за период и повторное
 * распознавание: общий контракт админки (ставит задание и читает состояние)
 * и воркера event-sales (выполняет и пишет ход). Состояние живёт в Redis
 * сутки; ключи не пересекаются с проверками разбора и методики.
 */

/** Сколько хранится состояние операции, сек (сутки). */
export const CALL_OPERATION_TTL_SEC = 24 * 3600;

/** Замок портала на время догона: срок на случай, когда воркер не дошёл до снятия. */
export const CALL_OPERATION_LOCK_TTL_SEC = 90 * 60;

/** Ключ состояния операции в Redis. */
export const callOperationKey = (operationId: string): string =>
    `call-report:operation:${operationId}`;

/** Ключ замка догона портала: одна операция на портал одновременно. */
export const callCatchUpLockKey = (domain: string): string =>
    `call-report:catch-up-lock:${domain.toLowerCase()}`;

/** Номер операции — uuid: чужие значения в ключ Redis не идут. */
export const CALL_OPERATION_ID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Ход операции: в очереди, идёт, готово, не выполнено (причина в error). */
export const CALL_OPERATION_STATUSES = [
    'queued',
    'running',
    'done',
    'error',
] as const;
export type CallOperationStatus = (typeof CALL_OPERATION_STATUSES)[number];

/** Виды операций: догон за период и повторное распознавание. */
export const CALL_OPERATION_KINDS = ['catch_up', 'retranscribe'] as const;
export type CallOperationKind = (typeof CALL_OPERATION_KINDS)[number];

/** Состояние операции — ответ админки на опрос. */
export interface CallOperationState<TResult> {
    operationId: string;
    kind: CallOperationKind;
    status: CallOperationStatus;
    domain: string;
    /** Причина отказа словами; null — ошибки нет. */
    error: string | null;
    /** Итог; null — ещё не готово или отказ. */
    result: TResult | null;
    /** Момент последнего изменения, ISO. */
    updatedAt: string;
}

/** Данные, из которых строится начальное состояние «в очереди». */
export interface CallOperationSeed {
    operationId: string;
    kind: CallOperationKind;
    domain: string;
}

/** Начальное состояние: задание поставлено, воркер ещё не взял. */
export const queuedCallOperation = <TResult>(
    seed: CallOperationSeed,
    now: Date,
): CallOperationState<TResult> => ({
    operationId: seed.operationId,
    kind: seed.kind,
    status: 'queued',
    domain: seed.domain,
    error: null,
    result: null,
    updatedAt: now.toISOString(),
});

/** Операция пошла: воркер взял задание. */
export const runningCallOperation = <TResult>(
    state: CallOperationState<TResult>,
    now: Date,
): CallOperationState<TResult> => ({
    ...state,
    status: 'running',
    error: null,
    updatedAt: now.toISOString(),
});

/** Операция готова: итог записан. */
export const doneCallOperation = <TResult>(
    state: CallOperationState<TResult>,
    result: TResult,
    now: Date,
): CallOperationState<TResult> => ({
    ...state,
    status: 'done',
    error: null,
    result,
    updatedAt: now.toISOString(),
});

/** Операция не выполнена: причина — словами, без кодов. */
export const failedCallOperation = <TResult>(
    state: CallOperationState<TResult>,
    error: string,
    now: Date,
): CallOperationState<TResult> => ({
    ...state,
    status: 'error',
    error,
    result: null,
    updatedAt: now.toISOString(),
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const isOneOf = <T extends string>(
    values: readonly T[],
    value: unknown,
): value is T =>
    typeof value === 'string' && (values as readonly string[]).includes(value);

/** Состояние из строки Redis; чужая форма или битый JSON — null. */
export function parseCallOperationState<TResult>(
    raw: string | null,
): CallOperationState<TResult> | null {
    if (!raw) return null;
    try {
        const value: unknown = JSON.parse(raw);
        if (
            !isRecord(value) ||
            typeof value.operationId !== 'string' ||
            typeof value.domain !== 'string' ||
            !isOneOf(CALL_OPERATION_KINDS, value.kind) ||
            !isOneOf(CALL_OPERATION_STATUSES, value.status)
        ) {
            return null;
        }
        return value as unknown as CallOperationState<TResult>;
    } catch {
        return null;
    }
}
