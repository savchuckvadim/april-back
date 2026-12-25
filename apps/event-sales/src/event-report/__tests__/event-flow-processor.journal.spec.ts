import { EnumEventFlowStatus } from '@lib/event-report-flow';
import { MAX_SLOT_RETRIES } from '../constants/event-flow.const';
import {
    EVENT_REPORT_BITRIX_MESSAGE,
    EVENT_REPORT_BITRIX_STAGE,
    EventReportBitrixError,
} from '../lib/event-report-bitrix.error';
import {
    DOMAIN,
    OPERATION_ID,
    makeHarness,
    makeJob,
} from './event-flow-processor.fixture';

/** Аргумент вызова мока по номеру — без any. */
const argOf = (mock: jest.Mock, call: number, index: number): unknown =>
    (mock.mock.calls[call] as unknown[])[index];

/*
 * Журнал отчёта на 3 дня (04.12.2026): итог каждой попытки — с текстом для
 * экрана и журнала и этапом сбоя; по нему админка показывает «Отчёты с
 * ошибкой» и повторяет отчёт, когда статус операции уже истёк.
 */
describe('EventFlowProcessor — журнал отчёта', () => {
    it('выполнен: «в работе» с моментом начала, затем «выполнен» — те же моменты, что в статусе', async () => {
        const harness = makeHarness({
            status: EnumEventFlowStatus.QUEUED,
            acquired: true,
        });

        await harness.processor.handle(makeJob().job);

        const startedAt = argOf(harness.status.setRunning, 0, 2);
        expect(typeof startedAt).toBe('string');
        expect(harness.journal.markRunning).toHaveBeenCalledWith(
            DOMAIN,
            OPERATION_ID,
            startedAt,
        );
        expect(harness.journal.markDone).toHaveBeenCalledWith(
            DOMAIN,
            OPERATION_ID,
            argOf(harness.status.setDone, 0, 3),
        );
        expect(
            harness.journal.markDone.mock.invocationCallOrder[0],
        ).toBeLessThan(harness.status.setDone.mock.invocationCallOrder[0]);
        expect(harness.journal.markFailed).not.toHaveBeenCalled();
    });

    it('упал на записи: этап write, оба текста — раньше замка и статуса failed', async () => {
        const harness = makeHarness({
            status: EnumEventFlowStatus.QUEUED,
            acquired: true,
        });
        harness.execute.mockRejectedValue(
            new EventReportBitrixError(
                EVENT_REPORT_BITRIX_STAGE.write,
                new Error('Request failed with status code 500'),
            ),
        );

        await expect(
            harness.processor.handle(makeJob().job),
        ).rejects.toBeInstanceOf(EventReportBitrixError);

        expect(harness.journal.markFailed).toHaveBeenCalledWith(
            DOMAIN,
            OPERATION_ID,
            {
                at: argOf(harness.status.setFailed, 0, 3),
                stage: EVENT_REPORT_BITRIX_STAGE.write,
                screen: EVENT_REPORT_BITRIX_MESSAGE.write,
                journal: expect.stringContaining('status code 500') as string,
            },
        );
        const journaledAt =
            harness.journal.markFailed.mock.invocationCallOrder[0];
        expect(journaledAt).toBeLessThan(
            harness.settle.mock.invocationCallOrder[0],
        );
        expect(journaledAt).toBeLessThan(
            harness.status.setFailed.mock.invocationCallOrder[0],
        );
    });

    it('перекладки исчерпаны — в журнале сбой без этапа ядра', async () => {
        const harness = makeHarness({
            status: EnumEventFlowStatus.QUEUED,
            acquired: false,
        });

        await harness.processor.handle(makeJob(MAX_SLOT_RETRIES).job);

        expect(harness.journal.markFailed).toHaveBeenCalledWith(
            DOMAIN,
            OPERATION_ID,
            expect.objectContaining({
                stage: null,
                screen: expect.stringContaining(
                    'Очередь портала перегружена',
                ) as string,
            }),
        );
    });
});
