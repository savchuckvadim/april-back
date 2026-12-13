import { Logger } from '@nestjs/common';
import { ETimeZone } from '@lib/shared/lib/date';
import type { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import { IncompleteBatchError } from '../../shared/lib/batch-completeness.util';
import {
    isReportTaskOverdue,
    isReportTaskOverdueNow,
    reportTaskRowOf,
    type ReportTaskRow,
} from '../lib/report-tasks-overdue.util';
import { KpiTasksReader } from '../use-cases/kpi-tasks.reader';

const TZ = ETimeZone.EUROPE_MOSCOW;
const NOW = Date.parse('2026-12-10T12:00:00+03:00');

const task = (patch: Partial<ReportTaskRow>): ReportTaskRow => ({
    id: 1,
    deadlineAt: Date.parse('2026-12-09T18:00:00+03:00'),
    closedAt: null,
    closed: false,
    ...patch,
});

describe('просрочка задачи', () => {
    it('разбор строки ответа camelCase: настоящий статус, срок и закрытие', () => {
        expect(
            reportTaskRowOf(
                {
                    id: '7',
                    deadline: '2026-12-09T18:00:00+03:00',
                    closedDate: '2026-12-09T19:00:00+03:00',
                    status: '-1',
                    realStatus: '5',
                },
                TZ,
            ),
        ).toEqual({
            id: 7,
            deadlineAt: Date.parse('2026-12-09T18:00:00+03:00'),
            closedAt: Date.parse('2026-12-09T19:00:00+03:00'),
            closed: true,
        });
        expect(reportTaskRowOf({ id: '0' }, TZ)).toBeNull();
    });

    it('«ждёт контроля» — закрыта', () => {
        expect(reportTaskRowOf({ id: 1, status: '4' }, TZ)?.closed).toBe(true);
        expect(reportTaskRowOf({ id: 1, status: '3' }, TZ)?.closed).toBe(false);
    });

    it('закрыта позже срока — просрочена, вовремя — нет', () => {
        const deadlineAt = Date.parse('2026-12-09T18:00:00+03:00');
        expect(
            isReportTaskOverdue(
                task({ closed: true, closedAt: deadlineAt + 1 }),
                NOW,
            ),
        ).toBe(true);
        expect(
            isReportTaskOverdue(
                task({ closed: true, closedAt: deadlineAt - 1 }),
                NOW,
            ),
        ).toBe(false);
        expect(isReportTaskOverdue(task({ closed: true }), NOW)).toBe(false);
    });

    it('открыта: срок прошёл — просрочена, срок впереди — ещё нет; без срока — нет', () => {
        expect(isReportTaskOverdue(task({}), NOW)).toBe(true);
        expect(
            isReportTaskOverdue(
                task({ deadlineAt: Date.parse('2026-12-11T10:00:00+03:00') }),
                NOW,
            ),
        ).toBe(false);
        expect(isReportTaskOverdue(task({ deadlineAt: null }), NOW)).toBe(
            false,
        );
    });

    it('«просрочено сейчас» — только открытые с прошедшим сроком', () => {
        expect(isReportTaskOverdueNow(task({}), NOW)).toBe(true);
        expect(
            isReportTaskOverdueNow(task({ closed: true, closedAt: NOW }), NOW),
        ).toBe(false);
    });
});

/** Битрикс: на каждую команду — страница задач из карты «ключ → задачи». */
function createBitrix(pages: Record<string, { id: number }[]>, drop?: string) {
    const pending: string[] = [];
    const getList = jest.fn<void, [string, Record<string, unknown>]>(key => {
        pending.push(key);
    });
    const callBatchWithConcurrency = jest.fn(() => {
        const result: Record<string, unknown> = {};
        for (const key of pending.splice(0)) {
            if (key === drop) continue;
            result[key] = { tasks: pages[key] ?? [] };
        }
        return Promise.resolve([
            { result, result_total: {}, result_error: {} },
        ] as unknown as IBitrixBatchResponseResult[]);
    });
    return {
        bitrix: {
            batch: { task: { getList } },
            api: { callBatchWithConcurrency },
        },
        getList,
        callBatchWithConcurrency,
    };
}

const range = (from: number, count: number) =>
    Array.from({ length: count }, (_, index) => ({ id: from + index }));

describe('KpiTasksReader', () => {
    const query = {
        domain: 'a.bitrix24.ru',
        departament: [
            { ID: '1', NAME: 'А', LAST_NAME: 'Б' },
            { ID: '2', NAME: 'В', LAST_NAME: 'Г' },
        ],
        groupId: 41,
        deadlineFrom: '2026-12-01',
        deadlineTo: '2026-12-11',
    };

    it('страницы по 50 через >ID: следующий раунд — только у кого страница полная', async () => {
        const mocks = createBitrix({
            tasks_user_1_0: range(1, 50),
            tasks_user_1_1: range(51, 3),
            tasks_user_2_0: range(500, 2),
        });
        const reader = new KpiTasksReader(mocks.bitrix, TZ, new Logger('t'));

        const tasks = await reader.load(query);

        expect(tasks.get('1')).toHaveLength(53);
        expect(tasks.get('2')).toHaveLength(2);
        expect(mocks.callBatchWithConcurrency).toHaveBeenCalledTimes(2);
        expect(mocks.getList.mock.calls.map(call => call[0])).toEqual([
            'tasks_user_1_0',
            'tasks_user_2_0',
            'tasks_user_1_1',
        ]);
        expect(mocks.getList.mock.calls[2][1]).toEqual({
            RESPONSIBLE_ID: '1',
            GROUP_ID: 41,
            '>=DEADLINE': '2026-12-01',
            '<DEADLINE': '2026-12-11',
            '>ID': 50,
        });
    });

    it('пропавшая команда — громкая ошибка, а не тихий ноль', async () => {
        const mocks = createBitrix({}, 'tasks_user_2_0');
        const reader = new KpiTasksReader(mocks.bitrix, TZ, new Logger('t'));

        await expect(reader.load(query)).rejects.toBeInstanceOf(
            IncompleteBatchError,
        );
    });

    it('несколько выборок одним проходом: свои ключи, фильтры создания/закрытия/изменения, без дублей', async () => {
        const mocks = createBitrix({
            tasks_user_1_0: [{ id: 5 }, { id: 7 }],
            tasks_user_1_q1_0: [{ id: 7 }, { id: 9 }],
            tasks_user_2_0: range(100, 50),
            tasks_user_2_1: range(150, 1),
        });
        const reader = new KpiTasksReader(mocks.bitrix, TZ, new Logger('t'));

        const result = await reader.loadRaw(
            query,
            [
                { deadlineFrom: '2026-12-11', createdTo: '2026-12-12' },
                {
                    closedFrom: '2026-12-11',
                    closedTo: '2026-12-12',
                    changedFrom: '2026-12-11',
                },
            ],
            ['ID', 'TITLE'],
        );

        expect(mocks.getList.mock.calls.map(call => call[0])).toEqual([
            'tasks_user_1_0',
            'tasks_user_1_q1_0',
            'tasks_user_2_0',
            'tasks_user_2_q1_0',
            'tasks_user_2_1',
        ]);
        expect(mocks.getList.mock.calls[1][1]).toEqual({
            RESPONSIBLE_ID: '1',
            GROUP_ID: 41,
            '>=CLOSED_DATE': '2026-12-11',
            '<CLOSED_DATE': '2026-12-12',
            '>=CHANGED_DATE': '2026-12-11',
            '>ID': 0,
        });
        expect(mocks.getList.mock.calls[0][1]).toMatchObject({
            '<CREATED_DATE': '2026-12-12',
        });
        expect(result.tasks.get('1')?.map(row => row['id'])).toEqual([5, 7, 9]);
        expect(result.tasks.get('2')).toHaveLength(51);
        expect(result.truncatedUserIds).toEqual([]);
        expect(mocks.callBatchWithConcurrency).toHaveBeenCalledTimes(2);
    });

    it('только открытые: фильтр по настоящему статусу', async () => {
        const mocks = createBitrix({});
        const reader = new KpiTasksReader(mocks.bitrix, TZ, new Logger('t'));

        await reader.load({
            ...query,
            deadlineFrom: undefined,
            deadlineTo: '2026-12-10T12:00:00+03:00',
            openOnly: true,
        });

        expect(mocks.getList.mock.calls[0][1]).toEqual({
            RESPONSIBLE_ID: '1',
            GROUP_ID: 41,
            '<DEADLINE': '2026-12-10T12:00:00+03:00',
            '!REAL_STATUS': ['4', '5'],
            '>ID': 0,
        });
    });
});
