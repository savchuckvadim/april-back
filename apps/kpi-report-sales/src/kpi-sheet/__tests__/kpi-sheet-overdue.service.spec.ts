import {
    REPORT_TASK_STORE_MODE,
    resolveReportSheetSettings,
} from '@lib/portal-lib/store/app-settings';
import {
    factRow,
    readySync,
    taskStoreFixture,
    type TaskStoreFixtureOptions,
} from '../../task-store/source/__tests__/task-store-source.fixture';

const readySyncOf = (groupId: number) => readySync({ groupId });
import { KpiSheetOverdueService } from '../services/kpi-sheet-overdue.service';

const mockCount = jest.fn<Promise<Map<string, number>>, [unknown, string]>();
jest.mock('../../report', () => ({
    KpiTasksCounter: jest.fn().mockImplementation(() => ({ count: mockCount })),
}));

const ACTIVE = resolveReportSheetSettings({
    enabled: true,
    spreadsheet: '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789',
    tabName: '',
    todayHourly: false,
    backfillDays: 3,
});

const setup = (
    options: {
        groupId?: number | undefined;
        active?: boolean;
        users?: unknown[];
        store?: TaskStoreFixtureOptions;
    } = {},
) => {
    const groupId = 'groupId' in options ? options.groupId : 15;
    const pbx = {
        init: jest.fn(() =>
            Promise.resolve({
                bitrix: { batch: {}, api: {} },
                PortalModel: { getConfiguredSalesTaskGroupId: () => groupId },
            }),
        ),
    };
    const structure = {
        getStructure: jest.fn(() =>
            Promise.resolve({
                salesDepartments: [
                    {
                        allUsers: options.users ?? [
                            { ID: '7', NAME: 'Анна', LAST_NAME: 'Тестова' },
                            { ID: '8', NAME: 'Пётр' },
                        ],
                    },
                ],
            }),
        ),
    };
    const portals = { requirePortalId: jest.fn(() => Promise.resolve(5n)) };
    const values = {
        upsertDay: jest.fn(
            (_p: bigint, _d: string, _c: string, map: Map<number, number>) =>
                Promise.resolve(map.size),
        ),
    };
    const settings = {
        forDomain: jest.fn(() =>
            Promise.resolve(
                options.active === false
                    ? { ...ACTIVE, enabled: false }
                    : ACTIVE,
            ),
        ),
    };
    const store = taskStoreFixture(options.store);
    const service = new KpiSheetOverdueService(
        pbx as never,
        structure as never,
        portals as never,
        values as never,
        settings as never,
        store.source as never,
    );
    return { service, pbx, values, store };
};

describe('KpiSheetOverdueService', () => {
    beforeEach(() => {
        mockCount.mockReset();
        mockCount.mockResolvedValue(
            new Map([
                ['7', 3],
                ['8', 0],
            ]),
        );
    });

    it('граница — начало следующего местного дня (Новосибирск), Z-формат; открытые задачи группы обзвона', async () => {
        const { service, values } = setup();
        const now = new Date('2026-12-20T16:50:00.000Z');
        expect(
            await service.snapshot('alfacentr.bitrix24.ru', '2026-12-20', now),
        ).toBe(2);
        expect(mockCount).toHaveBeenCalledWith(
            expect.objectContaining({
                domain: 'alfacentr.bitrix24.ru',
                groupId: 15,
                deadlineTo: '2026-12-20T17:00:00.000Z',
                createdTo: '2026-12-20T17:00:00.000Z',
                openOnly: true,
                departament: [
                    { ID: '7', NAME: 'Анна', LAST_NAME: 'Тестова' },
                    { ID: '8', NAME: 'Пётр', LAST_NAME: '' },
                ],
            }),
            'Google-таблица: просрочено на конец дня',
        );
        // Снимок до конца дня — закрытые позже не досчитываются.
        expect(mockCount).toHaveBeenCalledTimes(1);
        // Нули пишутся: «0» — снимок был, просрочек нет.
        expect(values.upsertDay).toHaveBeenCalledWith(
            5n,
            '2026-12-20',
            'tasks_open_overdue_eod',
            new Map([
                [7, 3],
                [8, 0],
            ]),
            now,
        );
    });

    it('снимок после конца дня (догоняющий) — прибавляются задачи, закрытые после конца дня', async () => {
        const { service, values } = setup();
        mockCount
            .mockResolvedValueOnce(new Map([['7', 1]]))
            .mockResolvedValueOnce(
                new Map([
                    ['7', 2],
                    ['8', 4],
                ]),
            );
        const now = new Date('2026-12-20T18:50:00.000Z');
        await service.snapshot('alfacentr.bitrix24.ru', '2026-12-20', now);
        expect(mockCount).toHaveBeenCalledTimes(2);
        const [, second] = mockCount.mock.calls;
        expect(second[0]).toEqual(
            expect.objectContaining({
                deadlineTo: '2026-12-20T17:00:00.000Z',
                createdTo: '2026-12-20T17:00:00.000Z',
                closedFrom: '2026-12-20T17:00:00.000Z',
            }),
        );
        expect(second[0]).not.toHaveProperty('openOnly');
        expect(values.upsertDay).toHaveBeenCalledWith(
            5n,
            '2026-12-20',
            'tasks_open_overdue_eod',
            new Map([
                [7, 3],
                [8, 4],
            ]),
            now,
        );
    });

    it('режим on, строки загрузки нет — прежний путь (Битрикс) с причиной в журнале', async () => {
        const { service, values, store } = setup({
            store: { mode: REPORT_TASK_STORE_MODE.on, sync: null },
        });
        const now = new Date('2026-12-20T16:50:00.000Z');
        await service.snapshot('alfacentr.bitrix24.ru', '2026-12-20', now);
        expect(mockCount).toHaveBeenCalledTimes(1);
        expect(store.lines()).toEqual([
            '[task-store] alfacentr.bitrix24.ru лист Google «Просрочено на конец дня»: считаем из Битрикса — задачи портала в базу ещё не загружались',
        ]);
        expect(values.upsertDay).toHaveBeenCalledTimes(1);
    });

    it('режим on, база готова — без счётчиков Битрикса; после конца дня плюс закрытые позже (без двойного счёта переоткрытых)', async () => {
        const rows = [
            factRow(1, {
                groupId: 15,
                deadlineAt: new Date('2026-12-20T10:00:00Z'),
            }),
            factRow(2, {
                groupId: 15,
                deadlineAt: new Date('2026-12-20T17:30:00Z'),
            }),
            factRow(4, {
                groupId: 15,
                status: 5,
                deadlineAt: new Date('2026-12-20T10:00:00Z'),
                closedAt: new Date('2026-12-20T17:20:00Z'),
            }),
            // Переоткрыта, дата закрытия осталась — считается один раз (открытая).
            factRow(5, {
                groupId: 15,
                responsibleId: 8,
                deadlineAt: new Date('2026-12-20T10:00:00Z'),
                closedAt: new Date('2026-12-20T17:40:00Z'),
            }),
        ];
        const before = setup({
            store: {
                mode: REPORT_TASK_STORE_MODE.on,
                rows,
                sync: readySyncOf(15),
            },
        });
        await before.service.snapshot(
            'alfacentr.bitrix24.ru',
            '2026-12-20',
            new Date('2026-12-20T16:50:00.000Z'),
        );
        expect(mockCount).not.toHaveBeenCalled();
        // Перед снимком — дочитка («Пересчитать»-вид: всегда).
        expect(before.store.entry.refresh).toHaveBeenCalledWith(
            'alfacentr.bitrix24.ru',
        );
        expect(before.values.upsertDay.mock.calls[0][3]).toEqual(
            new Map([
                [7, 1],
                [8, 1],
            ]),
        );
        const after = setup({
            store: {
                mode: REPORT_TASK_STORE_MODE.on,
                rows,
                sync: readySyncOf(15),
            },
        });
        await after.service.snapshot(
            'alfacentr.bitrix24.ru',
            '2026-12-20',
            new Date('2026-12-20T18:50:00.000Z'),
        );
        expect(after.values.upsertDay.mock.calls[0][3]).toEqual(
            new Map([
                [7, 2],
                [8, 1],
            ]),
        );
    });

    it('Москва — граница 21:00 UTC', async () => {
        const { service } = setup();
        await service.snapshot(
            'april-garant.bitrix24.ru',
            '2026-12-20',
            new Date('2026-12-20T20:50:00.000Z'),
        );
        expect(mockCount.mock.calls[0][0]).toEqual(
            expect.objectContaining({ deadlineTo: '2026-12-20T21:00:00.000Z' }),
        );
    });

    it('группа задач обзвона не задана — в Битрикс не ходим, снимка нет', async () => {
        const { service, values } = setup({ groupId: undefined });
        expect(
            await service.snapshot('alfacentr.bitrix24.ru', '2026-12-20'),
        ).toBeNull();
        expect(mockCount).not.toHaveBeenCalled();
        expect(values.upsertDay).not.toHaveBeenCalled();
    });

    it('запись в таблицу выключена или нет сотрудников — снимка нет', async () => {
        const off = setup({ active: false });
        expect(
            await off.service.snapshot('alfacentr.bitrix24.ru', '2026-12-20'),
        ).toBeNull();
        expect(off.pbx.init).not.toHaveBeenCalled();
        const empty = setup({ users: [] });
        expect(
            await empty.service.snapshot('alfacentr.bitrix24.ru', '2026-12-20'),
        ).toBeNull();
        expect(mockCount).not.toHaveBeenCalled();
    });
});
