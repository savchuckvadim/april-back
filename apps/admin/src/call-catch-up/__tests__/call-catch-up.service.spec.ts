import {
    BadRequestException,
    ConflictException,
    NotFoundException,
} from '@nestjs/common';
import { JobNames, QueueNames } from '@lib/queue';
import {
    CALL_OPERATION_ID_PATTERN,
    type CallCatchUpState,
    type CallOperationState,
} from '@lib/call-lib/call-report/call-catch-up';
import { CallCatchUpService } from '../services/call-catch-up.service';

const DOMAIN = 'gsr.bitrix24.ru';
/** «Сейчас» для проверки периода: 29.11.2026, 12:00 по Москве. */
const NOW = new Date('2026-11-29T09:00:00.000Z');

const COUNT = {
    domain: DOMAIN,
    dateFrom: '2026-11-02',
    dateTo: '2026-11-27',
    mode: 'count' as const,
};

const makeDeps = (
    options: {
        lock?: { acquired: true } | { acquired: false; holder: string | null };
        stored?: CallOperationState<unknown> | null;
        dispatchError?: Error;
    } = {},
) => {
    const order: string[] = [];
    const store = {
        acquireCatchUpLock: jest.fn(() => {
            order.push('lock');
            return Promise.resolve(options.lock ?? { acquired: true });
        }),
        releaseCatchUpLock: jest.fn(() => {
            order.push('release');
            return Promise.resolve();
        }),
        write: jest.fn((state: CallOperationState<unknown>) => {
            order.push('write');
            return Promise.resolve(state);
        }),
        read: jest.fn().mockResolvedValue(options.stored ?? null),
    };
    const queueDispatcher = {
        dispatch: options.dispatchError
            ? jest.fn().mockRejectedValue(options.dispatchError)
            : jest.fn(() => {
                  order.push('dispatch');
                  return Promise.resolve({});
              }),
    };
    const service = new CallCatchUpService(
        store as never,
        queueDispatcher as never,
    );
    return { service, store, queueDispatcher, order };
};

describe('CallCatchUpService.start', () => {
    it('подсчёт: замок портала → состояние «в очереди» → задание воркеру; ответ — номер операции', async () => {
        const { service, queueDispatcher, order, store } = makeDeps();
        const state = await service.start(
            { ...COUNT, requestedBy: 'owner' },
            NOW,
        );
        expect(state).toMatchObject({
            kind: 'catch_up',
            status: 'queued',
            domain: DOMAIN,
            error: null,
            result: null,
        });
        expect(state.operationId).toMatch(CALL_OPERATION_ID_PATTERN);
        expect(order).toEqual(['lock', 'write', 'dispatch']);
        expect(store.acquireCatchUpLock).toHaveBeenCalledWith(
            DOMAIN,
            state.operationId,
        );
        expect(queueDispatcher.dispatch).toHaveBeenCalledWith(
            QueueNames.CALL_REPORT,
            JobNames.CALL_REPORT_CATCH_UP,
            {
                operationId: state.operationId,
                domain: DOMAIN,
                mode: 'count',
                dateFrom: '2026-11-02',
                dateTo: '2026-11-27',
                requestedBy: 'owner',
            },
            state.operationId,
            expect.objectContaining({ attempts: 1, removeOnComplete: true }),
        );
    });

    it('запуск: лимит едет воркеру; карточки по умолчанию НЕ создаются', async () => {
        const { service, queueDispatcher } = makeDeps();
        await service.start({ ...COUNT, mode: 'run', maxCalls: 130 }, NOW);
        const [, , data] = (
            queueDispatcher.dispatch.mock.calls as unknown[][]
        )[0];
        expect(data).toMatchObject({
            mode: 'run',
            maxCalls: 130,
            createSmartItem: false,
        });
    });

    it('запуск: карточки можно включить', async () => {
        const { service, queueDispatcher } = makeDeps();
        await service.start(
            { ...COUNT, mode: 'run', maxCalls: 10, createSmartItem: true },
            NOW,
        );
        const [, , data] = (
            queueDispatcher.dispatch.mock.calls as unknown[][]
        )[0];
        expect(data).toMatchObject({ createSmartItem: true });
    });

    it('подсчёт: лимит и карточки в задание не попадают, даже если присланы', async () => {
        const { service, queueDispatcher } = makeDeps();
        await service.start(
            { ...COUNT, maxCalls: 50, createSmartItem: true },
            NOW,
        );
        const [, , data] = (
            queueDispatcher.dispatch.mock.calls as unknown[][]
        )[0];
        expect(data).not.toHaveProperty('maxCalls');
        expect(data).not.toHaveProperty('createSmartItem');
    });

    it('запуск без maxCalls — отказ словами; замок не берётся, задание не ставится', async () => {
        const { service, store, queueDispatcher } = makeDeps();
        await expect(
            service.start({ ...COUNT, mode: 'run' }, NOW),
        ).rejects.toThrow(BadRequestException);
        await expect(
            service.start({ ...COUNT, mode: 'run' }, NOW),
        ).rejects.toThrow('укажите, сколько звонков поставить');
        expect(store.acquireCatchUpLock).not.toHaveBeenCalled();
        expect(queueDispatcher.dispatch).not.toHaveBeenCalled();
    });

    it.each([
        ['глубже 62 суток', { dateFrom: '2026-09-01' }, 'не дальше 62 суток'],
        [
            'конец в будущем',
            { dateTo: '2026-12-05' },
            'не может быть в будущем',
        ],
        [
            'начало позже конца',
            { dateFrom: '2026-11-20', dateTo: '2026-11-10' },
            'не может быть позже',
        ],
        ['не дата', { dateFrom: 'вчера' }, 'ГГГГ-ММ-ДД'],
    ])(
        'период: %s — 400 с текстом по-русски, замок не берётся',
        async (_name, patch, text) => {
            const { service, store, queueDispatcher } = makeDeps();
            const call = service.start({ ...COUNT, ...patch }, NOW);
            await expect(call).rejects.toThrow(BadRequestException);
            await expect(
                service.start({ ...COUNT, ...patch }, NOW),
            ).rejects.toThrow(text);
            expect(store.acquireCatchUpLock).not.toHaveBeenCalled();
            expect(queueDispatcher.dispatch).not.toHaveBeenCalled();
        },
    );

    it('на портале уже идёт догон — 409 с номером той операции, второе задание не ставится', async () => {
        const { service, queueDispatcher, store } = makeDeps({
            lock: { acquired: false, holder: 'op-first' },
        });
        const call = service.start(COUNT, NOW);
        await expect(call).rejects.toThrow(ConflictException);
        await expect(service.start(COUNT, NOW)).rejects.toThrow(
            'уже идёт догон звонков (операция op-first)',
        );
        expect(queueDispatcher.dispatch).not.toHaveBeenCalled();
        expect(store.write).not.toHaveBeenCalled();
    });

    it('домен берётся без пробелов по краям', async () => {
        const { service, store } = makeDeps();
        await service.start({ ...COUNT, domain: `  ${DOMAIN} ` }, NOW);
        expect(store.acquireCatchUpLock).toHaveBeenCalledWith(
            DOMAIN,
            expect.any(String),
        );
    });

    it('постановка упала — замок снимается, ошибка идёт дальше', async () => {
        const { service, store } = makeDeps({
            dispatchError: new Error('redis down'),
        });
        await expect(service.start(COUNT, NOW)).rejects.toThrow('redis down');
        expect(store.releaseCatchUpLock).toHaveBeenCalledWith(
            DOMAIN,
            expect.any(String),
        );
    });
});

describe('CallCatchUpService.status', () => {
    const stored: CallCatchUpState = {
        operationId: '0b9f1c9e-6f0e-4a59-9f2b-0f7a8c1d2e3f',
        kind: 'catch_up',
        status: 'running',
        domain: DOMAIN,
        error: null,
        result: null,
        updatedAt: '2026-11-29T09:05:00.000Z',
    };

    it('состояние из Redis как есть', async () => {
        await expect(
            makeDeps({ stored }).service.status(stored.operationId),
        ).resolves.toEqual(stored);
    });

    it('нет операции — 404 со словами «запустите заново»', async () => {
        await expect(
            makeDeps().service.status(stored.operationId),
        ).rejects.toThrow(NotFoundException);
        await expect(
            makeDeps().service.status(stored.operationId),
        ).rejects.toThrow('Запустите догон заново');
    });

    it('операция другого вида (повторное распознавание) здесь не читается', async () => {
        const other = { ...stored, kind: 'retranscribe' as const };
        await expect(
            makeDeps({ stored: other }).service.status(stored.operationId),
        ).rejects.toThrow(NotFoundException);
    });
});
