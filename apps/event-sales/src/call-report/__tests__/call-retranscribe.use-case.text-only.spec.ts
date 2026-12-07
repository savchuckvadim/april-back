import type { CallRetranscribeJobData } from '@lib/call-lib/call-report/call-catch-up';
import { JobNames } from '@lib/queue/constants/job-names.enum';
import { QueueNames } from '@lib/queue/constants/queue-names.enum';
import { CallRetranscribeUseCase } from '../use-cases/call-retranscribe.use-case';
import { retranscribePayloadOf } from '../use-cases/call-retranscribe.util';

/**
 * Режим «только расшифровка»: флаг из задания воркера доходит до нагрузки
 * TRANSCRIBE; без флага нагрузка прежняя (поля нет).
 */
const DOMAIN = 'gsr.bitrix24.ru';

const ROW = {
    id: '4461',
    dedupKey: `${DOMAIN}:622561`,
    domain: DOMAIN,
    activityId: '622561',
    callId: 'call_1',
    callStartedAt: new Date('2026-11-25T08:47:00.000Z'),
    status: 'done',
    text: 'текст',
    durationSec: '800',
    entityType: 'deal',
    entityId: '95725',
    userId: '323',
};

const JOB: CallRetranscribeJobData = {
    operationId: '0b9f1c9e-6f0e-4a59-9f2b-0f7a8c1d2e3f',
    domain: DOMAIN,
    transcriptionIds: ['4461'],
};

const run = async (data: CallRetranscribeJobData) => {
    const dispatcher = { dispatch: jest.fn().mockResolvedValue({}) };
    const useCase = new CallRetranscribeUseCase(
        {
            read: jest.fn().mockResolvedValue(null),
            write: jest.fn((state: unknown) => Promise.resolve(state)),
        } as never,
        { findPipelineById: jest.fn().mockResolvedValue(ROW) } as never,
        dispatcher as never,
        {
            resolve: jest.fn().mockResolvedValue({ createSmartEnabled: true }),
        } as never,
        { get: jest.fn() } as never,
    );
    await useCase.execute(data);
    return dispatcher.dispatch;
};

describe('CallRetranscribeUseCase: «только расшифровка»', () => {
    it('textOnly доходит до нагрузки TRANSCRIBE вместе с retranscribe', async () => {
        const dispatch = await run({ ...JOB, textOnly: true });
        expect(dispatch).toHaveBeenCalledWith(
            QueueNames.CALL_REPORT,
            JobNames.CALL_REPORT_TRANSCRIBE,
            expect.objectContaining({ retranscribe: true, textOnly: true }),
            `${DOMAIN}:622561`,
            expect.anything(),
        );
    });

    it('без флага (и с false) нагрузка прежняя — поля textOnly нет', async () => {
        for (const data of [JOB, { ...JOB, textOnly: false }]) {
            const dispatch = await run(data);
            const payload = (dispatch.mock.calls as unknown[][])[0][2];
            expect(payload).toMatchObject({ retranscribe: true });
            expect(payload).not.toHaveProperty('textOnly');
        }
    });
});

describe('retranscribePayloadOf: textOnly', () => {
    it('флаг добавляет только поле textOnly, остальное как без него', () => {
        const plain = retranscribePayloadOf(ROW as never, true);
        expect(plain).not.toHaveProperty('textOnly');
        expect(retranscribePayloadOf(ROW as never, true, true)).toEqual({
            ...plain,
            textOnly: true,
        });
    });
});
