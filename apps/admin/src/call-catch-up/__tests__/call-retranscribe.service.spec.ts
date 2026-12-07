import { BadRequestException, NotFoundException } from '@nestjs/common';
import { JobNames, QueueNames } from '@lib/queue';
import {
    CALL_OPERATION_ID_PATTERN,
    type CallOperationState,
    type CallRetranscribeState,
} from '@lib/call-lib/call-report/call-catch-up';
import { CallRetranscribeService } from '../services/call-retranscribe.service';

const DOMAIN = 'gsr.bitrix24.ru';

const makeDeps = (
    options: {
        /** Номера, которые найдены на портале запроса. */
        own?: string[];
        stored?: CallOperationState<unknown> | null;
    } = {},
) => {
    const order: string[] = [];
    const store = {
        write: jest.fn((state: CallOperationState<unknown>) => {
            order.push('write');
            return Promise.resolve(state);
        }),
        read: jest.fn().mockResolvedValue(options.stored ?? null),
    };
    const transcriptionStore = {
        findLiteByIds: jest.fn((_domain: string, ids: readonly string[]) =>
            Promise.resolve(
                ids
                    .filter(id => (options.own ?? ids).includes(id))
                    .map(id => ({ id })),
            ),
        ),
    };
    const queueDispatcher = {
        dispatch: jest.fn(() => {
            order.push('dispatch');
            return Promise.resolve({});
        }),
    };
    const service = new CallRetranscribeService(
        store as never,
        transcriptionStore as never,
        queueDispatcher as never,
    );
    return { service, store, transcriptionStore, queueDispatcher, order };
};

describe('CallRetranscribeService.start', () => {
    it('строки своего портала: состояние «в очереди» пишется до постановки задания; ответ — номер операции', async () => {
        const { service, queueDispatcher, transcriptionStore, order } =
            makeDeps();
        const state = await service.start({
            domain: DOMAIN,
            transcriptionIds: ['4461', '4500'],
            requestedBy: 'owner',
        });
        expect(state).toMatchObject({
            kind: 'retranscribe',
            status: 'queued',
            domain: DOMAIN,
        });
        expect(state.operationId).toMatch(CALL_OPERATION_ID_PATTERN);
        expect(transcriptionStore.findLiteByIds).toHaveBeenCalledWith(DOMAIN, [
            '4461',
            '4500',
        ]);
        expect(order).toEqual(['write', 'dispatch']);
        expect(queueDispatcher.dispatch).toHaveBeenCalledWith(
            QueueNames.CALL_REPORT,
            JobNames.CALL_REPORT_RETRANSCRIBE,
            {
                operationId: state.operationId,
                domain: DOMAIN,
                transcriptionIds: ['4461', '4500'],
                requestedBy: 'owner',
            },
            state.operationId,
            expect.objectContaining({ attempts: 1, removeOnComplete: true }),
        );
    });

    it('строки чужого портала — отказ всему запросу с перечнем номеров, в очередь ничего не идёт', async () => {
        const { service, queueDispatcher, store } = makeDeps({ own: ['4461'] });
        const call = service.start({
            domain: DOMAIN,
            transcriptionIds: ['4461', '9999', '8888'],
        });
        await expect(call).rejects.toThrow(BadRequestException);
        await expect(
            service.start({
                domain: DOMAIN,
                transcriptionIds: ['4461', '9999', '8888'],
            }),
        ).rejects.toThrow(
            'Расшифровки 9999, 8888 не найдены на портале gsr.bitrix24.ru',
        );
        expect(store.write).not.toHaveBeenCalled();
        expect(queueDispatcher.dispatch).not.toHaveBeenCalled();
    });

    it('textOnly: true доходит до задания воркеру; false и без флага — поля в задании нет', async () => {
        const dataOf = async (textOnly?: boolean) => {
            const { service, queueDispatcher } = makeDeps();
            await service.start({
                domain: DOMAIN,
                transcriptionIds: ['4461'],
                ...(textOnly === undefined ? {} : { textOnly }),
            });
            return (queueDispatcher.dispatch.mock.calls as unknown[][])[0][2];
        };
        expect(await dataOf(true)).toMatchObject({ textOnly: true });
        expect(await dataOf(false)).not.toHaveProperty('textOnly');
        expect(await dataOf()).not.toHaveProperty('textOnly');
    });

    it('домен берётся без пробелов по краям', async () => {
        const { service, transcriptionStore } = makeDeps();
        await service.start({
            domain: `  ${DOMAIN}  `,
            transcriptionIds: ['4461'],
        });
        expect(transcriptionStore.findLiteByIds).toHaveBeenCalledWith(DOMAIN, [
            '4461',
        ]);
    });
});

describe('CallRetranscribeService.status', () => {
    const stored: CallRetranscribeState = {
        operationId: '0b9f1c9e-6f0e-4a59-9f2b-0f7a8c1d2e3f',
        kind: 'retranscribe',
        status: 'done',
        domain: DOMAIN,
        error: null,
        result: { requested: 2, queued: 2, skipped: [] },
        updatedAt: '2026-11-29T09:05:00.000Z',
    };

    it('состояние из Redis как есть', async () => {
        await expect(
            makeDeps({ stored }).service.status(stored.operationId),
        ).resolves.toEqual(stored);
    });

    it('нет операции или операция другого вида — 404', async () => {
        await expect(
            makeDeps().service.status(stored.operationId),
        ).rejects.toThrow(NotFoundException);
        await expect(
            makeDeps({
                stored: { ...stored, kind: 'catch_up' as const },
            }).service.status(stored.operationId),
        ).rejects.toThrow(NotFoundException);
    });
});
