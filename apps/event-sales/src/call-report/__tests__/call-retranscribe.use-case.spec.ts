import { NotFoundException } from '@nestjs/common';
import {
    queuedCallOperation,
    type CallOperationState,
    type CallRetranscribeJobData,
    type CallRetranscribeResult,
} from '@lib/call-lib/call-report/call-catch-up';
import { JobNames } from '@lib/queue/constants/job-names.enum';
import { QueueNames } from '@lib/queue/constants/queue-names.enum';
import { CallRetranscribeUseCase } from '../use-cases/call-retranscribe.use-case';
import { RETRANSCRIBE_REASONS } from '../use-cases/call-retranscribe.util';

const DOMAIN = 'gsr.bitrix24.ru';

const OP = '0b9f1c9e-6f0e-4a59-9f2b-0f7a8c1d2e3f';

const rowOf = (overrides: Record<string, unknown> = {}) => ({
    id: '4461',
    dedupKey: `${DOMAIN}:622561`,
    domain: DOMAIN,
    activityId: '622561',
    callId: 'call_1',
    callStartedAt: new Date('2026-11-25T08:47:00.000Z'),
    status: 'done',
    text: 'Пожалуйста подождите завершение обработки',
    durationSec: '800',
    entityType: 'lead',
    entityId: '95725',
    userId: '323',
    ...overrides,
});

const JOB: CallRetranscribeJobData = {
    operationId: OP,
    domain: DOMAIN,
    transcriptionIds: ['4461'],
};

const makeDeps = (
    rows: Record<string, ReturnType<typeof rowOf> | null>,
    options: { createSmartEnabled?: boolean; dispatchError?: Error } = {},
) => {
    const written: CallOperationState<CallRetranscribeResult>[] = [];
    const store = {
        read: jest
            .fn()
            .mockResolvedValue(
                queuedCallOperation<CallRetranscribeResult>(
                    { operationId: OP, kind: 'retranscribe', domain: DOMAIN },
                    new Date(),
                ),
            ),
        write: jest.fn((state: CallOperationState<CallRetranscribeResult>) => {
            written.push(state);
            return Promise.resolve(state);
        }),
    };
    const transcriptionStore = {
        findPipelineById: jest.fn((id: string) => {
            const row = rows[id];
            return row
                ? Promise.resolve(row)
                : Promise.reject(
                      new NotFoundException('Transcription not found'),
                  );
        }),
    };
    const dispatcher = {
        dispatch: options.dispatchError
            ? jest.fn().mockRejectedValue(options.dispatchError)
            : jest.fn().mockResolvedValue({}),
    };
    const settings = {
        resolve: jest.fn().mockResolvedValue({
            createSmartEnabled: options.createSmartEnabled ?? true,
        }),
    };
    const useCase = new CallRetranscribeUseCase(
        store as never,
        transcriptionStore as never,
        dispatcher as never,
        settings as never,
        { get: jest.fn() } as never,
    );
    return { useCase, store, written, dispatcher, settings };
};

describe('CallRetranscribeUseCase', () => {
    it('ставит задание TRANSCRIBE с флагом повторного распознавания и ключом звонка как номером задания', async () => {
        const { useCase, dispatcher } = makeDeps({ '4461': rowOf() });
        await useCase.execute(JOB);
        expect(dispatcher.dispatch).toHaveBeenCalledTimes(1);
        expect(dispatcher.dispatch).toHaveBeenCalledWith(
            QueueNames.CALL_REPORT,
            JobNames.CALL_REPORT_TRANSCRIBE,
            {
                domain: DOMAIN,
                activityId: 622561,
                dealId: 95725,
                entityType: 'lead',
                callId: 'call_1',
                callStartedAtIso: '2026-11-25T08:47:00.000Z',
                durationSec: 800,
                callerUserId: 323,
                createSmartItem: true,
                retranscribe: true,
            },
            `${DOMAIN}:622561`,
            expect.objectContaining({ attempts: 2, removeOnComplete: true }),
        );
    });

    it('итог: «идёт» записывается раньше, потом «готово» с числом поставленных', async () => {
        const { useCase, written } = makeDeps({
            '4461': rowOf(),
            '4500': rowOf({
                id: '4500',
                dedupKey: `${DOMAIN}:3`,
                activityId: '3',
            }),
        });
        const state = await useCase.execute({
            ...JOB,
            transcriptionIds: ['4461', '4500'],
        });
        expect(written.map(item => item.status)).toEqual(['running', 'done']);
        expect(state.result).toEqual({ requested: 2, queued: 2, skipped: [] });
    });

    it('строка чужого портала — отказ по ней, остальные ставятся', async () => {
        const { useCase, dispatcher } = makeDeps({
            '4461': rowOf(),
            '9999': rowOf({ id: '9999', domain: 'other.bitrix24.ru' }),
        });
        const state = await useCase.execute({
            ...JOB,
            transcriptionIds: ['9999', '4461'],
        });
        expect(state.result).toEqual({
            requested: 2,
            queued: 1,
            skipped: [
                {
                    transcriptionId: '9999',
                    reason: RETRANSCRIBE_REASONS.foreignPortal,
                },
            ],
        });
        expect(dispatcher.dispatch).toHaveBeenCalledTimes(1);
    });

    it('домен сравнивается без учёта регистра', async () => {
        const { useCase, dispatcher } = makeDeps({
            '4461': rowOf({ domain: 'GSR.bitrix24.ru' }),
        });
        await useCase.execute(JOB);
        expect(dispatcher.dispatch).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['строки нет', {}, RETRANSCRIBE_REASONS.notFound],
        [
            'звонок в очереди',
            { '4461': rowOf({ status: 'queued' }) },
            RETRANSCRIBE_REASONS.busy,
        ],
        [
            'звонок в работе',
            { '4461': rowOf({ status: 'processing' }) },
            RETRANSCRIBE_REASONS.busy,
        ],
        [
            'ручная расшифровка без ключа звонка',
            { '4461': rowOf({ dedupKey: null }) },
            RETRANSCRIBE_REASONS.noCall,
        ],
        [
            'владелец — не сделка и не лид',
            { '4461': rowOf({ entityType: 'smart' }) },
            RETRANSCRIBE_REASONS.noCall,
        ],
        [
            'нет номера дела',
            { '4461': rowOf({ activityId: null }) },
            RETRANSCRIBE_REASONS.noCall,
        ],
    ])(
        '%s — в итоге с причиной словами, в очередь не ставится',
        async (_name, rows, reason) => {
            const { useCase, dispatcher } = makeDeps(
                rows as Record<string, ReturnType<typeof rowOf>>,
            );
            const state = await useCase.execute(JOB);
            expect(state.status).toBe('done');
            expect(state.result).toEqual({
                requested: 1,
                queued: 0,
                skipped: [{ transcriptionId: '4461', reason }],
            });
            expect(dispatcher.dispatch).not.toHaveBeenCalled();
        },
    );
});
