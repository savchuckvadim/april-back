import {
    ConflictException,
    ForbiddenException,
    NotFoundException,
} from '@nestjs/common';
import { BxSuperUserService } from '@lib/bx-department/services/bx-super-user.service';
import { DuplicateEntityType } from '@lib/portal-lib/pbx-duplicate/type/duplicate.type';
import { JobNames, QueueDispatcherService, QueueNames } from '@/modules/queue';
import { DATA_IMPORT_STATUS } from '../constants/data-import.const';
import { DataImportAccessService } from '../services/data-import-access.service';
import { DataImportNotifier } from '../services/data-import.notifier';
import { DataImportCancelUseCase } from '../use-cases/data-import-cancel.use-case';
import { DataImportDuplicatesStartUseCase } from '../use-cases/data-import-duplicates-start.use-case';
import { DataImportStatusUseCase } from '../use-cases/data-import-status.use-case';
import { DOMAIN, makeSession, makeStore } from './fixtures/data-import.fakes';

const setup = async (
    patch: Parameters<typeof makeSession>[0] = {},
    superUser = false,
) => {
    const { store, writeStore } = makeStore();
    await store.saveSession(makeSession(patch));
    const status = new DataImportStatusUseCase(store, writeStore);
    const queue = { dispatch: jest.fn().mockResolvedValue({}) };
    const notifier = { notify: jest.fn() };
    const superUsers = { isSuperUser: jest.fn().mockResolvedValue(superUser) };
    const access = new DataImportAccessService(
        superUsers as unknown as BxSuperUserService,
    );
    return {
        store,
        queue,
        notifier,
        status,
        start: new DataImportDuplicatesStartUseCase(
            store,
            status,
            queue as unknown as QueueDispatcherService,
            access,
        ),
        cancel: new DataImportCancelUseCase(
            store,
            status,
            access,
            notifier as unknown as DataImportNotifier,
        ),
    };
};

describe('запуск проверки дублей', () => {
    // '10' — автор загрузки в фикстуре.
    const dto = { domain: DOMAIN, requesterUserId: '10', socketId: 's1' };

    it('ставит задачу в очередь загрузок с номером запуска и снимает старую отмену', async () => {
        const { start, store, queue } = await setup();
        await store.setCancelRequested(DOMAIN, 'imp1', true);

        const view = await start.execute('imp1', dto);

        expect(view.session.status).toBe('duplicates_queued');
        expect(view.session.duplicatesStartedByUserId).toBe('10');
        expect(await store.isCancelRequested(DOMAIN, 'imp1')).toBe(false);
        const session = await store.getSession(DOMAIN, 'imp1');
        expect(queue.dispatch).toHaveBeenCalledWith(
            QueueNames.KPI_DATA_IMPORT,
            JobNames.DATA_IMPORT_DUPLICATES,
            {
                domain: DOMAIN,
                importId: 'imp1',
                runId: session?.runId,
                requesterUserId: '10',
                socketId: 's1',
            },
            'data-import:duplicates:imp1',
            { removeOnComplete: true, removeOnFail: true },
        );
    });

    it('идущая проверка не дублируется, готовая — только с forceRefresh', async () => {
        const running = await setup({
            status: DATA_IMPORT_STATUS.duplicates_running,
        });
        await running.start.execute('imp1', dto);
        expect(running.queue.dispatch).not.toHaveBeenCalled();

        const done = await setup({
            status: DATA_IMPORT_STATUS.duplicates_done,
        });
        await done.start.execute('imp1', dto);
        expect(done.queue.dispatch).not.toHaveBeenCalled();
        await done.start.execute('imp1', { ...dto, forceRefresh: true });
        expect(done.queue.dispatch).toHaveBeenCalledTimes(1);
    });

    it('чужую загрузку запустить нельзя — 403; суперпользователю можно', async () => {
        const stranger = await setup();
        await expect(
            stranger.start.execute('imp1', { ...dto, requesterUserId: '99' }),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(stranger.queue.dispatch).not.toHaveBeenCalled();

        const su = await setup({}, true);
        await su.start.execute('imp1', { ...dto, requesterUserId: '99' });
        expect(su.queue.dispatch).toHaveBeenCalledTimes(1);
    });

    it('после начала записи проверка не перезапускается — 409; после отката можно', async () => {
        for (const status of [
            DATA_IMPORT_STATUS.write_running,
            DATA_IMPORT_STATUS.write_done,
            DATA_IMPORT_STATUS.write_failed,
            DATA_IMPORT_STATUS.rollback_running,
        ]) {
            const { start, queue } = await setup({ status });
            await expect(
                start.execute('imp1', { ...dto, forceRefresh: true }),
            ).rejects.toBeInstanceOf(ConflictException);
            expect(queue.dispatch).not.toHaveBeenCalled();
        }
        const rolledBack = await setup({
            status: DATA_IMPORT_STATUS.rollback_done,
        });
        await rolledBack.start.execute('imp1', dto);
        expect(rolledBack.queue.dispatch).toHaveBeenCalledTimes(1);
    });

    it('чужой портал или устаревшая загрузка — 404', async () => {
        const { start } = await setup();
        await expect(
            start.execute('imp1', { ...dto, domain: 'other.bitrix24.ru' }),
        ).rejects.toBeInstanceOf(NotFoundException);
    });
});

describe('остановка проверки дублей', () => {
    it('ждущая очереди — сразу «остановлена» с событием', async () => {
        const { cancel, store, notifier } = await setup({
            status: DATA_IMPORT_STATUS.duplicates_queued,
        });
        const view = await cancel.execute('imp1', {
            domain: DOMAIN,
            requesterUserId: '10',
        });
        expect(view.session.status).toBe('cancelled');
        expect(await store.isCancelRequested(DOMAIN, 'imp1')).toBe(true);
        expect(notifier.notify).toHaveBeenCalledWith(
            'data-import:duplicates:cancelled',
            { importId: 'imp1', domain: DOMAIN, status: 'cancelled' },
        );
    });

    it('идущая — только флаг, статус меняет воркер', async () => {
        const { cancel, store } = await setup({
            status: DATA_IMPORT_STATUS.duplicates_running,
            duplicatesStartedByUserId: '10',
        });
        const view = await cancel.execute('imp1', {
            domain: DOMAIN,
            requesterUserId: '10',
        });
        expect(view.session.status).toBe('duplicates_running');
        expect(await store.isCancelRequested(DOMAIN, 'imp1')).toBe(true);
    });

    it('чужую загрузку остановить нельзя — 403; суперпользователю можно', async () => {
        const stranger = await setup({
            status: DATA_IMPORT_STATUS.duplicates_running,
        });
        await expect(
            stranger.cancel.execute('imp1', {
                domain: DOMAIN,
                requesterUserId: '99',
            }),
        ).rejects.toBeInstanceOf(ForbiddenException);

        const superUser = await setup(
            { status: DATA_IMPORT_STATUS.duplicates_running },
            true,
        );
        await superUser.cancel.execute('imp1', {
            domain: DOMAIN,
            requesterUserId: '99',
        });
        expect(await superUser.store.isCancelRequested(DOMAIN, 'imp1')).toBe(
            true,
        );
    });

    it('нечего останавливать — флаг не ставится', async () => {
        const { cancel, store } = await setup();
        await cancel.execute('imp1', { domain: DOMAIN, requesterUserId: '10' });
        expect(await store.isCancelRequested(DOMAIN, 'imp1')).toBe(false);
    });
});

describe('состояние загрузки', () => {
    it('отдаёт страницу совпадений и не светит служебные поля', async () => {
        const { status, store } = await setup({
            status: DATA_IMPORT_STATUS.duplicates_done,
            runId: 'run',
            duplicates: {
                companies: 3,
                newCompanies: 0,
                withMatches: 3,
                byVia: { inn: 3, phone: 0, email: 0, title: 0 },
                matches: 3,
                fromImports: { companies: 0, matches: 0, imports: [] },
                commands: 3,
                requests: 1,
                durationMs: 1,
                warnings: [],
            },
        });
        const company = (groupKey: string) => ({
            groupKey,
            rowNumbers: [2],
            title: groupKey,
            inn: null,
            matches: [],
        });
        const summary = (await store.getSession(DOMAIN, 'imp1'))?.duplicates;
        if (!summary) throw new Error('нет итога');
        await store.saveDuplicates(DOMAIN, 'imp1', {
            summary,
            companies: [company('a'), company('b'), company('c')],
        });

        const view = await status.execute(DOMAIN, 'imp1', {
            offset: 1,
            limit: 1,
        });
        expect(view.duplicates).toMatchObject({
            total: 3,
            offset: 1,
            limit: 1,
            companies: [{ groupKey: 'b' }],
        });
        expect(view.session).not.toHaveProperty('runId');
        expect(view.session).not.toHaveProperty('fileSha256');
        expect(view.progress).toBeNull();
    });

    it('у компании с совпадениями — куда допишем; контакт без компании — дописать некуда', async () => {
        const summary = {
            companies: 2,
            newCompanies: 0,
            withMatches: 2,
            byVia: { inn: 1, phone: 1, email: 0, title: 0 },
            matches: 2,
            fromImports: { companies: 0, matches: 0, imports: [] },
            commands: 2,
            requests: 1,
            durationMs: 1,
            warnings: [],
        };
        const { status, store } = await setup({
            status: DATA_IMPORT_STATUS.duplicates_done,
            duplicates: summary,
        });
        const ref = { title: 'Ромашка', assignedById: 1 };
        await store.saveDuplicates(DOMAIN, 'imp1', {
            summary,
            companies: [
                {
                    groupKey: 'a',
                    rowNumbers: [2],
                    title: 'a',
                    inn: null,
                    matches: [
                        {
                            ...ref,
                            entityType: DuplicateEntityType.COMPANY,
                            id: 77,
                            via: 'inn',
                            value: '7700000009',
                            source: 'RQ_INN',
                        },
                    ],
                },
                {
                    groupKey: 'b',
                    rowNumbers: [3],
                    title: 'b',
                    inn: null,
                    matches: [
                        {
                            ...ref,
                            entityType: DuplicateEntityType.CONTACT,
                            id: 900,
                            via: 'phone',
                            value: '9000000002',
                            source: 'findbycomm',
                        },
                    ],
                },
            ],
        });

        const view = await status.execute(DOMAIN, 'imp1');
        const targets = view.duplicates?.companies.map(c => c.mergeTarget);
        expect(targets).toEqual([
            {
                companyId: 77,
                via: 'inn',
                title: 'Ромашка',
                contact: null,
                candidates: 1,
            },
            null,
        ]);
    });
});
