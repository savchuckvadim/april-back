import { Logger } from '@nestjs/common';
import type { Job } from 'bull';
import type { KpiSheetQueueJob } from '@lib/kpi-sheet';
import { KpiSheetQueueProcessor } from '../queue/kpi-sheet.processor';

const DOMAIN = 'alfacentr.bitrix24.ru';

const jobOf = (
    data: KpiSheetQueueJob,
    attemptsMade = 0,
    attempts = 3,
): Job<KpiSheetQueueJob> =>
    ({
        data,
        attemptsMade,
        opts: { attempts },
    }) as unknown as Job<KpiSheetQueueJob>;

const SNAPSHOT: KpiSheetQueueJob = {
    kind: 'overdue_snapshot',
    domain: DOMAIN,
    day: '2026-12-20',
};

const setup = () => {
    const writes = { run: jest.fn(() => Promise.resolve()) };
    const overdue = { snapshot: jest.fn(() => Promise.resolve(2)) };
    const error = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
    const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
    return {
        processor: new KpiSheetQueueProcessor(
            writes as never,
            overdue as never,
        ),
        writes,
        overdue,
        error,
        warn,
    };
};

describe('KpiSheetQueueProcessor', () => {
    afterEach(() => jest.restoreAllMocks());

    it('сбой снимка пробрасывается (повтор Bull); не последняя попытка — warn', async () => {
        const { processor, overdue, error, warn } = setup();
        overdue.snapshot.mockRejectedValueOnce(new Error('QUERY_LIMIT'));
        await expect(processor.handle(jobOf(SNAPSHOT, 0))).rejects.toThrow(
            'QUERY_LIMIT',
        );
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('попытка 1'));
        expect(error).not.toHaveBeenCalled();
    });

    it('последняя попытка снимка — тревога в телеграм', async () => {
        const { processor, overdue, error } = setup();
        overdue.snapshot.mockRejectedValueOnce(new Error('обрыв'));
        await expect(processor.handle(jobOf(SNAPSHOT, 2))).rejects.toThrow(
            'обрыв',
        );
        expect(error).toHaveBeenCalledWith(
            expect.stringContaining('попыток больше нет'),
            { telegram: true, domain: DOMAIN },
        );
    });

    it('сбой записи не роняет джобу — тревога', async () => {
        const { processor, writes, error } = setup();
        writes.run.mockRejectedValueOnce(new Error('база'));
        await processor.handle(
            jobOf({
                kind: 'write',
                domain: DOMAIN,
                reason: 'nightly',
                stamp: '2026-12-21',
            }),
        );
        expect(error).toHaveBeenCalledWith(
            expect.stringContaining('запись в таблицу упала'),
            { telegram: true, domain: DOMAIN },
        );
    });
});
