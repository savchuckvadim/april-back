import { JobNames } from '@/modules/queue';
import { DATA_IMPORT_STATUS } from '../constants/data-import.const';
import { DataImportDuplicatesRunner } from '../duplicates/data-import-duplicates.runner';
import { DataImportQueueProcessor } from '../queue/data-import.processor';
import { DataImportSlotGate } from '../queue/data-import-slot.gate';
import { DataImportSettingsResolver } from '../services/data-import-settings.resolver';
import { DataImportRollbackRunner } from '../write/data-import-rollback.runner';
import { DataImportWriteRunner } from '../write/data-import-write.runner';
import { DOMAIN, makeSession, makeStore } from './fixtures/data-import.fakes';

const SETTINGS = { batchSize: 50, pauseMs: 3000, maxParallel: 2, maxRows: 100 };

const setup = async (acquired: boolean) => {
    const { store } = makeStore();
    await store.saveSession(
        makeSession({
            status: DATA_IMPORT_STATUS.duplicates_queued,
            runId: 'run1',
            writeRunId: 'w1',
        }),
    );
    const release = jest.fn().mockResolvedValue(undefined);
    const renew = jest.fn().mockResolvedValue(true);
    const gate = {
        enter: jest
            .fn()
            .mockResolvedValue(
                acquired
                    ? { status: 'acquired', slot: { release, renew } }
                    : { status: 'busy', reason: 'portal-busy' },
            ),
    };
    const runner = {
        run: jest.fn().mockResolvedValue(undefined),
        finishCancelled: jest.fn(),
        fail: jest.fn(),
    };
    const writeRunner = { run: jest.fn().mockResolvedValue(undefined) };
    const rollbackRunner = { run: jest.fn().mockResolvedValue(undefined) };
    const processor = new DataImportQueueProcessor(
        gate as unknown as DataImportSlotGate,
        {
            resolve: jest.fn().mockResolvedValue(SETTINGS),
        } as unknown as DataImportSettingsResolver,
        runner as unknown as DataImportDuplicatesRunner,
        store,
        writeRunner as unknown as DataImportWriteRunner,
        rollbackRunner as unknown as DataImportRollbackRunner,
    );
    const add = jest.fn().mockResolvedValue({});
    const job = (patch = {}) => ({
        data: {
            domain: DOMAIN,
            importId: 'imp1',
            runId: 'run1',
            requesterUserId: '10',
            ...patch,
        },
        queue: { add },
    });
    return {
        store,
        gate,
        runner,
        writeRunner,
        rollbackRunner,
        processor,
        add,
        release,
        renew,
        job,
    };
};

describe('DataImportQueueProcessor', () => {
    it('занимает место портала по лимиту из настроек и освобождает после прогона', async () => {
        const { processor, gate, runner, release, job } = await setup(true);
        await processor.handleDuplicates(job());
        expect(gate.enter).toHaveBeenCalledWith(DOMAIN, 'imp1', 2);
        expect(runner.run).toHaveBeenCalledWith(
            expect.objectContaining({ importId: 'imp1' }),
            SETTINGS,
        );
        expect(release).toHaveBeenCalled();
    });

    it('место занято — перекладка с задержкой и новым jobId, прогона нет', async () => {
        const { processor, runner, add, job } = await setup(false);
        await processor.handleDuplicates(job({ slotRetries: 2 }));
        expect(runner.run).not.toHaveBeenCalled();
        expect(add).toHaveBeenCalledWith(
            JobNames.DATA_IMPORT_DUPLICATES,
            expect.objectContaining({ slotRetries: 3 }),
            expect.objectContaining({
                jobId: 'data-import:duplicates:imp1:r3',
                delay: 60000,
            }),
        );
    });

    it('перекладки исчерпаны — ошибка в статусе, без новой задачи', async () => {
        const { processor, runner, add, job } = await setup(false);
        await processor.handleDuplicates(job({ slotRetries: 240 }));
        expect(add).not.toHaveBeenCalled();
        expect(runner.fail).toHaveBeenCalled();
    });

    it('место занято, но проверку остановили — «остановлена», без перекладки', async () => {
        const { processor, runner, add, store, job } = await setup(false);
        await store.setCancelRequested(DOMAIN, 'imp1', true);
        await processor.handleDuplicates(job());
        expect(add).not.toHaveBeenCalled();
        expect(runner.finishCancelled).toHaveBeenCalled();
    });

    it('задача прошлого запуска не занимает место', async () => {
        const { processor, gate, job } = await setup(true);
        await processor.handleDuplicates(job({ runId: 'old' }));
        expect(gate.enter).not.toHaveBeenCalled();
    });

    it('запись: прогон с продлением места; освобождение даже при падении', async () => {
        const { processor, writeRunner, release, renew, job } =
            await setup(true);
        writeRunner.run.mockImplementationOnce(
            async (
                _job: unknown,
                _settings: unknown,
                renewSlot: () => Promise<boolean>,
            ) => {
                await renewSlot();
                throw new Error('boom');
            },
        );
        await expect(
            processor.handleWrite(job({ runId: 'w1' })),
        ).rejects.toThrow('boom');
        expect(renew).toHaveBeenCalled();
        expect(release).toHaveBeenCalled();
    });

    it('откат: место занято — перекладка своей задачей; перекладки кончились — статус «ошибка отката»', async () => {
        const { processor, rollbackRunner, add, store, job } =
            await setup(false);
        await processor.handleRollback(job({ runId: 'w1' }));
        expect(rollbackRunner.run).not.toHaveBeenCalled();
        expect(add).toHaveBeenCalledWith(
            JobNames.DATA_IMPORT_ROLLBACK,
            expect.objectContaining({ slotRetries: 1 }),
            expect.objectContaining({
                jobId: 'data-import:rollback:imp1:w1:r1',
            }),
        );
        await processor.handleRollback(job({ runId: 'w1', slotRetries: 240 }));
        expect((await store.getSession(DOMAIN, 'imp1'))?.status).toBe(
            DATA_IMPORT_STATUS.rollback_failed,
        );
    });

    it('устаревший запуск записи — мимо', async () => {
        const { processor, gate, job } = await setup(true);
        await processor.handleWrite(job({ runId: 'old' }));
        expect(gate.enter).not.toHaveBeenCalled();
    });
});
