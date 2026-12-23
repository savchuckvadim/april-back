import { REPORT_TASK_STORE_MODE } from '@lib/portal-lib/store/app-settings';
import type { ReportTaskStoreMode } from '@lib/portal-lib/store/app-settings';
import { KPI_TASK_STORE_REFRESH } from '../../task-store/source';
import {
    factRow,
    taskStoreFixture,
} from '../../task-store/source/__tests__/task-store-source.fixture';
import { DigestOverdueCounter } from '../use-cases/digest-overdue.counter';

const mockCount = jest.fn<Promise<Map<string, number>>, [unknown, string]>();
jest.mock('../../report', () => ({
    KpiTasksCounter: jest.fn().mockImplementation(() => ({ count: mockCount })),
}));

const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const NOW = new Date('2026-12-23T07:00:00Z');
const TARGET = { domain: DOMAIN, taskGroupId: 89 };

/** Сотрудник 7: две открытые просроченные, одна открытая в будущем, одна закрытая; сотрудник 8 — одна. */
const ROWS = [
    factRow(1, { deadlineAt: new Date('2026-12-20T10:00:00Z') }),
    factRow(2, { deadlineAt: new Date('2026-12-23T06:59:00Z') }),
    factRow(3, { deadlineAt: new Date('2026-12-23T08:00:00Z') }),
    factRow(4, {
        status: 5,
        deadlineAt: new Date('2026-12-20T10:00:00Z'),
        closedAt: new Date('2026-12-21T10:00:00Z'),
    }),
    factRow(5, { responsibleId: 8, status: 4 }),
    factRow(6, { responsibleId: 8, deadlineAt: null }),
    factRow(7, { responsibleId: 8 }),
    // Чужой ответственный и чужая группа — мимо.
    factRow(8, { responsibleId: 99 }),
    factRow(9, { groupId: 41 }),
];

const counterOf = (mode: ReportTaskStoreMode) => {
    const store = taskStoreFixture({ mode, rows: ROWS });
    const counter = new DigestOverdueCounter(
        {} as never,
        store.source.begin({
            domain: DOMAIN,
            groupId: 89,
            refresh: KPI_TASK_STORE_REFRESH.auto,
            now: NOW,
        }),
    );
    return { store, counter };
};

describe('DigestOverdueCounter: «просрочено сейчас»', () => {
    beforeEach(() => {
        mockCount.mockReset();
        mockCount.mockResolvedValue(
            new Map([
                ['7', 2],
                ['8', 1],
            ]),
        );
    });

    it('режим on — из базы: не закрыта, срок раньше «сейчас», ответственные выборки; Битрикс не трогается', async () => {
        const { counter, store } = counterOf(REPORT_TASK_STORE_MODE.on);
        expect(await counter.count(TARGET, [7, 8], NOW)).toEqual({
            value: new Map([
                ['7', 2],
                ['8', 1],
            ]),
            source: 'база',
        });
        expect(mockCount).not.toHaveBeenCalled();
        expect(store.facts.countByResponsible).toHaveBeenCalledWith({
            portalId: 5n,
            groupId: 89,
            responsibleIds: [7, 8],
            ranges: [{ openOnly: true, deadlineTo: NOW }],
        });
    });

    it('режим off — total команды на сотрудника, как раньше (тот же фильтр)', async () => {
        const { counter, store } = counterOf(REPORT_TASK_STORE_MODE.off);
        const result = await counter.count(TARGET, [7, 8], NOW);
        expect(result.source).toBe('Битрикс');
        expect(mockCount).toHaveBeenCalledWith(
            expect.objectContaining({
                groupId: 89,
                deadlineTo: NOW.toISOString(),
                openOnly: true,
            }),
            expect.any(String),
        );
        expect(store.syncs.find).not.toHaveBeenCalled();
    });

    it('shadow — Битрикс, сверка совпала', async () => {
        const { counter, store } = counterOf(REPORT_TASK_STORE_MODE.shadow);
        expect((await counter.count(TARGET, [7, 8], NOW)).source).toBe(
            'Битрикс',
        );
        expect(store.lines()).toEqual([
            expect.stringMatching(
                /^\[task-store check\] .* дайджест «просрочено сейчас» 2026-12-23T07:00:00\.000Z: совпало 2, расхождений 0; база на /,
            ),
        ]);
    });

    it('без порта хранилища — только Битрикс', async () => {
        const result = await new DigestOverdueCounter({} as never).count(
            TARGET,
            [7],
            NOW,
        );
        expect(result.source).toBe('Битрикс');
        expect(mockCount).toHaveBeenCalledTimes(1);
    });
});
