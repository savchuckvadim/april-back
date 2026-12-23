import { KpiTaskSyncRepository } from '../repositories/kpi-task-sync.repository';

const NOW = new Date('2026-12-23T00:40:00Z');

const syncRow = (status: string) => ({
    id: 'sync-1',
    createdAt: new Date('2026-12-21T00:10:00Z'),
    updatedAt: new Date('2026-12-23T00:40:00Z'),
    portalId: 1n,
    groupId: 89,
    cursorChangedAt: new Date('2026-12-22T23:50:00Z'),
    fullLoadedAt: new Date('2026-12-21T00:42:00Z'),
    openReloadedAt: null,
    deltaAt: new Date('2026-12-22T15:00:00Z'),
    status,
    rowsCount: 44_438,
    error: null,
});

const setup = (row: ReturnType<typeof syncRow> | null = null) => {
    const kpiTaskSync = {
        findUnique: jest.fn(() => Promise.resolve(row)),
        upsert: jest.fn(() => Promise.resolve({})),
    };
    return {
        repository: new KpiTaskSyncRepository({ kpiTaskSync } as never),
        kpiTaskSync,
    };
};

describe('KpiTaskSyncRepository', () => {
    it('строки нет — null', async () => {
        const { repository, kpiTaskSync } = setup();
        expect(await repository.find(1n)).toBeNull();
        expect(kpiTaskSync.findUnique).toHaveBeenCalledWith({
            where: { portalId: 1n },
        });
    });

    it('строка читается со всеми отметками; незнакомый статус — ошибка', async () => {
        const state = await setup(syncRow('ok')).repository.find(1n);
        expect(state).toEqual(
            expect.objectContaining({
                groupId: 89,
                status: 'ok',
                openReloadedAt: null,
                rowsCount: 44_438,
                fullLoadedAt: new Date('2026-12-21T00:42:00Z'),
            }),
        );
        const odd = await setup(syncRow('paused')).repository.find(1n);
        expect(odd?.status).toBe('error');
    });

    it('запись: новая строка с uuid и created_at; в обновлении — только переданное', async () => {
        const { repository, kpiTaskSync } = setup();
        const fullLoadedAt = new Date('2026-12-23T00:39:00Z');
        await repository.write(
            1n,
            {
                status: 'ok',
                groupId: 89,
                fullLoadedAt,
                openReloadedAt: fullLoadedAt,
                rowsCount: 44_500,
                error: null,
            },
            NOW,
        );
        const update = {
            status: 'ok',
            updatedAt: NOW,
            groupId: 89,
            fullLoadedAt,
            openReloadedAt: fullLoadedAt,
            rowsCount: 44_500,
            error: null,
        };
        expect(kpiTaskSync.upsert).toHaveBeenCalledWith({
            where: { portalId: 1n },
            create: {
                id: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
                portalId: 1n,
                createdAt: NOW,
                ...update,
            },
            update,
        });
    });

    it('начало прохода: только статус «идёт» — курсор, отметки и прежняя ошибка не трогаются', async () => {
        const { repository, kpiTaskSync } = setup();
        await repository.markLoading(1n, NOW);
        expect(kpiTaskSync.upsert).toHaveBeenCalledWith(
            expect.objectContaining({
                update: { status: 'loading', updatedAt: NOW },
            }),
        );
    });

    it('сбой прохода: статус и текст ошибки (обрезан до 2000 символов), курсор не трогается', async () => {
        const { repository, kpiTaskSync } = setup();
        await repository.markError(1n, 'я'.repeat(2_500), NOW);
        expect(kpiTaskSync.upsert).toHaveBeenCalledWith(
            expect.objectContaining({
                update: {
                    status: 'error',
                    updatedAt: NOW,
                    error: 'я'.repeat(2_000),
                },
            }),
        );
    });

    it('null в записи очищает поле, не переданное — не трогается', async () => {
        const { repository, kpiTaskSync } = setup();
        await repository.write(
            1n,
            { status: 'ok', cursorChangedAt: null, deltaAt: NOW },
            NOW,
        );
        expect(kpiTaskSync.upsert).toHaveBeenCalledWith(
            expect.objectContaining({
                update: {
                    status: 'ok',
                    updatedAt: NOW,
                    cursorChangedAt: null,
                    deltaAt: NOW,
                },
            }),
        );
    });
});
