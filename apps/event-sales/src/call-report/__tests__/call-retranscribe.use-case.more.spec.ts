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
import {
    RETRANSCRIBE_REASONS,
    retranscribePayloadOf,
} from '../use-cases/call-retranscribe.util';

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
    it('строка в статусе error перераспознаётся (это обычный случай после сбоя)', async () => {
        const { useCase, dispatcher } = makeDeps({
            '4461': rowOf({ status: 'error' }),
        });
        await useCase.execute(JOB);
        expect(dispatcher.dispatch).toHaveBeenCalledTimes(1);
    });

    it('карточки выключены на портале: лид перераспознаётся без базового элемента и без карточки разбора (skipCard)', async () => {
        const { useCase, dispatcher } = makeDeps(
            { '4461': rowOf() },
            { createSmartEnabled: false },
        );
        await useCase.execute(JOB);
        expect(dispatcher.dispatch).toHaveBeenCalledWith(
            QueueNames.CALL_REPORT,
            JobNames.CALL_REPORT_TRANSCRIBE,
            expect.objectContaining({
                entityType: 'lead',
                createSmartItem: false,
                skipCard: true,
            }),
            expect.any(String),
            expect.anything(),
        );
    });

    it('сбой постановки одной строки — причина «не удалось поставить», остальные идут', async () => {
        const { useCase } = makeDeps(
            { '4461': rowOf() },
            { dispatchError: new Error('redis down') },
        );
        const state = await useCase.execute(JOB);
        expect(state.result?.skipped).toEqual([
            { transcriptionId: '4461', reason: RETRANSCRIBE_REASONS.notQueued },
        ]);
    });

    it('сбой настроек портала — операция «не выполнена» с причиной словами, без исключения', async () => {
        const { useCase, written, settings } = makeDeps({ '4461': rowOf() });
        settings.resolve.mockRejectedValue(new Error('db down'));
        const state = await useCase.execute(JOB);
        expect(state.status).toBe('error');
        expect(state.error).toContain('Повторное распознавание не выполнено');
        expect(state.error).not.toContain('db down');
        expect(written[written.length - 1].status).toBe('error');
    });
});

describe('retranscribePayloadOf: звонки не из сделки и не из лида', () => {
    it.each([
        ['company', '22', 'company'],
        ['contact', '11', 'contact'],
    ])(
        'строка по «%s» — звонок без карточки (skipCard)',
        (entityType, entityId, expected) => {
            const payload = retranscribePayloadOf(
                rowOf({ entityType, entityId }) as never,
                true,
            );
            expect(payload).toMatchObject({
                entityType: expected,
                dealId: Number(entityId),
                skipCard: true,
                retranscribe: true,
            });
        },
    );

    it('строка без сущности (пустые тип и номер) — звонок без сущности и без карточки', () => {
        expect(
            retranscribePayloadOf(
                rowOf({ entityType: null, entityId: null }) as never,
                true,
            ),
        ).toMatchObject({ entityType: 'none', dealId: 0, skipCard: true });
    });

    it('сделка и лид — с карточкой, флага skipCard нет', () => {
        expect(
            retranscribePayloadOf(rowOf() as never, true),
        ).not.toHaveProperty('skipCard');
    });

    it.each([
        ['deal', '555'],
        ['lead', '95725'],
    ])(
        'карточки выключены на портале: «%s» — без карточки (skipCard)',
        (entityType, entityId) => {
            expect(
                retranscribePayloadOf(
                    rowOf({ entityType, entityId }) as never,
                    false,
                ),
            ).toMatchObject({
                entityType,
                createSmartItem: false,
                skipCard: true,
            });
        },
    );

    it('карточки выключены, звонок по компании — skipCard как и был (настройка его не снимает)', () => {
        expect(
            retranscribePayloadOf(
                rowOf({ entityType: 'company', entityId: '22' }) as never,
                false,
            ),
        ).toMatchObject({ entityType: 'company', skipCard: true });
    });

    it('тип без номера — строка не звонок конвейера', () => {
        expect(
            retranscribePayloadOf(rowOf({ entityId: null }) as never, true),
        ).toBeNull();
    });
});

describe('retranscribePayloadOf', () => {
    it('строка без домена — не звонок конвейера', () => {
        expect(
            retranscribePayloadOf(rowOf({ domain: null }) as never, true),
        ).toBeNull();
    });

    it('необязательные поля строки (звонивший, длительность) просто не заполняются', () => {
        const payload = retranscribePayloadOf(
            rowOf({ userId: null, durationSec: null, callId: null }) as never,
            false,
        );
        expect(payload).toMatchObject({
            callerUserId: undefined,
            durationSec: undefined,
            callId: undefined,
            createSmartItem: false,
            retranscribe: true,
        });
    });
});
