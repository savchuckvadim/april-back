import {
    CALL_OPERATION_ID_PATTERN,
    callCatchUpLockKey,
    callOperationKey,
    doneCallOperation,
    failedCallOperation,
    parseCallOperationState,
    queuedCallOperation,
    runningCallOperation,
} from '../call-operation.types';

const SEED = {
    operationId: '0b9f1c9e-6f0e-4a59-9f2b-0f7a8c1d2e3f',
    kind: 'catch_up' as const,
    domain: 'gsr.bitrix24.ru',
};
const T0 = new Date('2026-11-29T09:00:00.000Z');
const T1 = new Date('2026-11-29T09:05:00.000Z');

describe('состояние операции над звонками', () => {
    it('ключи Redis свои: состояние и замок догона портала', () => {
        expect(callOperationKey(SEED.operationId)).toBe(
            `call-report:operation:${SEED.operationId}`,
        );
        expect(callCatchUpLockKey('GSR.bitrix24.ru')).toBe(
            'call-report:catch-up-lock:gsr.bitrix24.ru',
        );
    });

    it('номер операции — только uuid', () => {
        expect(CALL_OPERATION_ID_PATTERN.test(SEED.operationId)).toBe(true);
        expect(CALL_OPERATION_ID_PATTERN.test('../../etc')).toBe(false);
    });

    it('ход: в очереди → идёт → готово; итог пишется, ошибки нет', () => {
        const queued = queuedCallOperation<{ n: number }>(SEED, T0);
        expect(queued).toEqual({
            ...SEED,
            status: 'queued',
            error: null,
            result: null,
            updatedAt: T0.toISOString(),
        });
        const running = runningCallOperation(queued, T1);
        expect(running.status).toBe('running');
        const done = doneCallOperation(running, { n: 3 }, T1);
        expect(done).toMatchObject({
            status: 'done',
            error: null,
            result: { n: 3 },
        });
    });

    it('отказ: причина словами, итога нет', () => {
        const failed = failedCallOperation(
            queuedCallOperation<{ n: number }>(SEED, T0),
            'Разбор звонков на портале выключен.',
            T1,
        );
        expect(failed).toMatchObject({
            status: 'error',
            error: 'Разбор звонков на портале выключен.',
            result: null,
        });
    });

    it('читается обратно из строки Redis', () => {
        const state = doneCallOperation(
            queuedCallOperation<{ n: number }>(SEED, T0),
            { n: 1 },
            T1,
        );
        expect(parseCallOperationState(JSON.stringify(state))).toEqual(state);
    });

    it('битый JSON, чужая форма, незнакомый статус и вид — null', () => {
        expect(parseCallOperationState(null)).toBeNull();
        expect(parseCallOperationState('{не json')).toBeNull();
        expect(parseCallOperationState('[]')).toBeNull();
        expect(
            parseCallOperationState(
                JSON.stringify({ ...SEED, status: 'lost' }),
            ),
        ).toBeNull();
        expect(
            parseCallOperationState(
                JSON.stringify({ ...SEED, kind: 'other', status: 'done' }),
            ),
        ).toBeNull();
    });
});
