import { ConflictException, ForbiddenException } from '@nestjs/common';
import { BxSuperUserService } from '@lib/bx-department/services/bx-super-user.service';
import { PBXService } from '@lib/pbx';
import { JobNames, QueueDispatcherService, QueueNames } from '@/modules/queue';
import { DATA_IMPORT_STATUS } from '../constants/data-import.const';
import { DataImportAccessService } from '../services/data-import-access.service';
import { DataImportNotifier } from '../services/data-import.notifier';
import { DataImportPreflightService } from '../services/data-import-preflight.service';
import { DataImportSettingsResolver } from '../services/data-import-settings.resolver';
import { DataImportCancelUseCase } from '../use-cases/data-import-cancel.use-case';
import { DataImportListUseCase } from '../use-cases/data-import-list.use-case';
import { DataImportRollbackUseCase } from '../use-cases/data-import-rollback.use-case';
import { DataImportStatusUseCase } from '../use-cases/data-import-status.use-case';
import { DataImportWriteStartUseCase } from '../use-cases/data-import-write-start.use-case';
import { DOMAIN, makeSession, makeStore } from './fixtures/data-import.fakes';

const SUMMARY = {
    companies: 1,
    newCompanies: 1,
    withMatches: 0,
    byVia: { inn: 0, phone: 0, email: 0, title: 0 },
    matches: 0,
    fromImports: { companies: 0, matches: 0, imports: [] },
    commands: 1,
    requests: 1,
    durationMs: 1,
    warnings: [],
};

const setup = async (
    patch: Parameters<typeof makeSession>[0] = {},
    options: { superUser?: boolean; pbxFails?: boolean } = {},
) => {
    const { store, writeStore } = makeStore();
    await store.saveSession(makeSession(patch));
    await store.saveAnalysis(DOMAIN, 'imp1', { companies: [], issues: [] });
    const status = new DataImportStatusUseCase(store, writeStore);
    const queue = { dispatch: jest.fn().mockResolvedValue({}) };
    const settings = {
        resolve: jest.fn().mockResolvedValue({
            batchSize: 50,
            pauseMs: 0,
            maxParallel: 3,
            maxRows: 100,
        }),
        fieldMapOverride: jest
            .fn()
            .mockResolvedValue({ override: {}, warnings: ['битая карта'] }),
    };
    const pbx = {
        init: options.pbxFails
            ? jest.fn().mockRejectedValue(new Error('down'))
            : jest.fn().mockResolvedValue({
                  bitrix: {
                      api: {
                          call: jest.fn().mockResolvedValue({ result: {} }),
                          addCmdBatch: jest.fn(),
                          callBatchWithConcurrency: jest.fn(),
                      },
                  },
                  PortalModel: {
                      getCompanyFieldByCode: () => undefined,
                      getContactField: () => undefined,
                      getFieldBitrixId: () => '',
                  },
              }),
    };
    const access = new DataImportAccessService({
        isSuperUser: jest.fn().mockResolvedValue(options.superUser ?? false),
    } as unknown as BxSuperUserService);
    const notifier = { notify: jest.fn() };
    return {
        store,
        writeStore,
        queue,
        notifier,
        start: new DataImportWriteStartUseCase(
            store,
            writeStore,
            status,
            queue as unknown as QueueDispatcherService,
            settings as unknown as DataImportSettingsResolver,
            new DataImportPreflightService(
                pbx as unknown as PBXService,
                settings as unknown as DataImportSettingsResolver,
            ),
            access,
        ),
        rollback: new DataImportRollbackUseCase(
            store,
            status,
            access,
            queue as unknown as QueueDispatcherService,
        ),
        cancel: new DataImportCancelUseCase(
            store,
            status,
            access,
            notifier as unknown as DataImportNotifier,
        ),
        list: new DataImportListUseCase(store, writeStore),
    };
};

const READY = {
    status: DATA_IMPORT_STATUS.duplicates_done,
    duplicates: SUMMARY,
};
const startDto = {
    domain: DOMAIN,
    // '10' — автор загрузки в фикстуре.
    requesterUserId: '10',
    responsibleIds: [5, 5, 6],
    actions: {
        matchedCompanies: 'skip' as const,
        overrides: [{ groupKey: 'inn:1', action: 'create' as const }],
    },
    socketId: 's1',
};

describe('запуск записи', () => {
    it('ставит запись в очередь с параметрами и номером запуска, отдаёт замечания preflight', async () => {
        const { start, queue, store } = await setup(READY);
        const result = await start.execute('imp1', startDto);
        const session = await store.getSession(DOMAIN, 'imp1');
        expect(result.status.session.status).toBe('write_queued');
        expect(result.warnings).toContain('битая карта');
        expect(session?.writeOptions).toEqual({
            responsibleIds: [5, 6],
            choice: {
                newCompanies: 'create',
                matchedCompanies: 'skip',
                overrides: { 'inn:1': 'create' },
            },
            socketId: 's1',
        });
        expect(queue.dispatch).toHaveBeenCalledWith(
            QueueNames.KPI_DATA_IMPORT,
            JobNames.DATA_IMPORT_WRITE,
            {
                domain: DOMAIN,
                importId: 'imp1',
                runId: session?.writeRunId,
                requesterUserId: '10',
                socketId: 's1',
            },
            `data-import:write:imp1:${session?.writeRunId}`,
            { removeOnComplete: true, removeOnFail: true },
        );
    });

    it('без проверки дублей — 409; идущая запись не дублируется; портал не ответил — запись всё равно в очередь', async () => {
        await expect(
            (await setup()).start.execute('imp1', startDto),
        ).rejects.toBeInstanceOf(ConflictException);

        const running = await setup({
            ...READY,
            status: DATA_IMPORT_STATUS.write_running,
        });
        await running.start.execute('imp1', startDto);
        expect(running.queue.dispatch).not.toHaveBeenCalled();

        const down = await setup(READY, { pbxFails: true });
        const result = await down.start.execute('imp1', startDto);
        expect(result.warnings.join()).toContain('не проверены');
        expect(down.queue.dispatch).toHaveBeenCalled();
    });

    it('остановленную и прерванную запись можно продолжить', async () => {
        for (const status of [
            DATA_IMPORT_STATUS.write_cancelled,
            DATA_IMPORT_STATUS.write_failed,
        ]) {
            const { start, queue } = await setup({ ...READY, status });
            await start.execute('imp1', startDto);
            expect(queue.dispatch).toHaveBeenCalled();
        }
    });
});

describe('чья загрузка (решение владельца 12.12.2026)', () => {
    it('чужую загрузку запустить нельзя — 403; суперпользователю можно', async () => {
        const stranger = await setup(READY);
        await expect(
            stranger.start.execute('imp1', {
                ...startDto,
                requesterUserId: '99',
            }),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(stranger.queue.dispatch).not.toHaveBeenCalled();

        const su = await setup(READY, { superUser: true });
        await su.start.execute('imp1', { ...startDto, requesterUserId: '99' });
        expect(su.queue.dispatch).toHaveBeenCalled();
    });

    it('запустивший запись, но не автор, не может ни остановить, ни откатить', async () => {
        const { cancel, rollback } = await setup({
            ...READY,
            status: DATA_IMPORT_STATUS.write_done,
            writeStartedByUserId: '20',
            writeRunId: 'run',
        });
        await expect(
            rollback.execute('imp1', { domain: DOMAIN, requesterUserId: '20' }),
        ).rejects.toBeInstanceOf(ForbiddenException);
        await expect(
            cancel.execute('imp1', { domain: DOMAIN, requesterUserId: '20' }),
        ).rejects.toBeInstanceOf(ForbiddenException);
    });
});

describe('остановка записи', () => {
    it('ждущая запись снимается сразу (write_cancelled), идущая — флагом', async () => {
        const queued = await setup({
            status: DATA_IMPORT_STATUS.write_queued,
            writeStartedByUserId: '10',
        });
        const view = await queued.cancel.execute('imp1', {
            domain: DOMAIN,
            requesterUserId: '10',
        });
        expect(view.session.status).toBe('write_cancelled');

        const running = await setup({
            status: DATA_IMPORT_STATUS.write_running,
            writeStartedByUserId: '10',
        });
        await running.cancel.execute('imp1', {
            domain: DOMAIN,
            requesterUserId: '10',
        });
        expect(await running.store.isCancelRequested(DOMAIN, 'imp1')).toBe(
            true,
        );
    });
});

describe('откат', () => {
    it('автор ставит откат в очередь; чужой — 403, суперпользователь — можно', async () => {
        const own = await setup({
            status: DATA_IMPORT_STATUS.write_done,
            writeRunId: 'w1',
        });
        const view = await own.rollback.execute('imp1', {
            domain: DOMAIN,
            requesterUserId: '10',
        });
        expect(view.session.status).toBe('rollback_queued');
        expect(own.queue.dispatch).toHaveBeenCalledWith(
            QueueNames.KPI_DATA_IMPORT,
            JobNames.DATA_IMPORT_ROLLBACK,
            expect.objectContaining({ importId: 'imp1' }),
            expect.stringMatching(/^data-import:rollback:imp1:/),
            { removeOnComplete: true, removeOnFail: true },
        );

        const stranger = await setup({
            status: DATA_IMPORT_STATUS.write_done,
            writeRunId: 'w1',
        });
        await expect(
            stranger.rollback.execute('imp1', {
                domain: DOMAIN,
                requesterUserId: '99',
            }),
        ).rejects.toBeInstanceOf(ForbiddenException);

        const su = await setup(
            { status: DATA_IMPORT_STATUS.write_done, writeRunId: 'w1' },
            { superUser: true },
        );
        await su.rollback.execute('imp1', {
            domain: DOMAIN,
            requesterUserId: '99',
        });
        expect(su.queue.dispatch).toHaveBeenCalled();
    });

    it('идущая запись — 409; запись не запускалась — 409', async () => {
        const running = await setup({
            status: DATA_IMPORT_STATUS.write_running,
            writeRunId: 'w1',
        });
        await expect(
            running.rollback.execute('imp1', {
                domain: DOMAIN,
                requesterUserId: '10',
            }),
        ).rejects.toBeInstanceOf(ConflictException);
        const never = await setup({
            status: DATA_IMPORT_STATUS.duplicates_done,
        });
        await expect(
            never.rollback.execute('imp1', {
                domain: DOMAIN,
                requesterUserId: '10',
            }),
        ).rejects.toBeInstanceOf(ConflictException);
    });
});

describe('список загрузок портала', () => {
    it('новые первыми, с итогом записи; истёкшие сессии вычищаются из индекса', async () => {
        const { list, writeStore, store } = await setup({
            status: DATA_IMPORT_STATUS.write_running,
        });
        await writeStore.addToIndex(DOMAIN, 'imp1', '2026-12-11T09:00:00.000Z');
        await writeStore.addToIndex(DOMAIN, 'gone', '2026-12-11T10:00:00.000Z');
        await writeStore.saveProgress(DOMAIN, 'imp1', {
            phase: 'write',
            percent: 40,
            done: 4,
            total: 10,
            created: 3,
            merged: 1,
            skipped: 0,
            failed: 0,
            requests: 2,
            updatedAt: 'x',
        });
        const result = await list.execute(DOMAIN);
        expect(result.items).toHaveLength(1);
        expect(result.items[0]).toMatchObject({
            importId: 'imp1',
            status: 'write_running',
            percent: 40,
        });
        expect(await writeStore.listIndex(DOMAIN, 10)).toEqual(['imp1']);
        expect(await store.getSession(DOMAIN, 'gone')).toBeNull();
    });
});
