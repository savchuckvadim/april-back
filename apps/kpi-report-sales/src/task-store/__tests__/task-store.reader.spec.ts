import { ETimeZone } from '@lib/shared/lib/date';
import {
    KpiTaskStoreReader,
    type KpiTaskStorePage,
} from '../use-cases/task-store.reader';
import { FakeTaskBitrix, GROUP, rawTask, rawTasks } from './task-store.fixture';

const MSK = ETimeZone.EUROPE_MOSCOW;

describe('KpiTaskStoreReader (страницы по одной, курсор >ID)', () => {
    it('120 задач — 3 страницы подряд с курсором >ID последней, start -1, конец на неполной', async () => {
        const bitrix = new FakeTaskBitrix(rawTasks(120));
        const reader = new KpiTaskStoreReader(bitrix, MSK);
        const pages: KpiTaskStorePage[] = [];
        const walk = await reader.walk(
            { GROUP_ID: GROUP },
            page => {
                pages.push(page);
                return Promise.resolve();
            },
            10,
        );
        expect(walk).toEqual({
            pages: 3,
            rows: 120,
            skipped: 0,
            complete: true,
        });
        expect(bitrix.calls.map(call => Number(call['>ID']))).toEqual([
            0, 50, 100,
        ]);
        expect(pages.map(page => page.rows.length)).toEqual([50, 50, 20]);
        expect(reader.requests).toBe(3);
    });

    it('ровно 100 задач — третья пустая страница заканчивает обход', async () => {
        const bitrix = new FakeTaskBitrix(rawTasks(100));
        const reader = new KpiTaskStoreReader(bitrix, MSK);
        const walk = await reader.walk({}, () => Promise.resolve(), 10);
        expect(walk.complete).toBe(true);
        expect(walk.pages).toBe(3);
    });

    it('предохранитель страниц: дошли до предела — complete: false, дальше не читаем', async () => {
        const bitrix = new FakeTaskBitrix(rawTasks(200));
        const reader = new KpiTaskStoreReader(bitrix, MSK);
        const walk = await reader.walk({}, () => Promise.resolve(), 2);
        expect(walk).toEqual({
            pages: 2,
            rows: 100,
            skipped: 0,
            complete: false,
        });
        expect(bitrix.calls).toHaveLength(2);
    });

    it('строка без статуса не записывается, но курсор идёт по её id', async () => {
        const tasks = rawTasks(50, id => (id === 50 ? { realStatus: '' } : {}));
        const bitrix = new FakeTaskBitrix([...tasks, rawTask(51)]);
        const reader = new KpiTaskStoreReader(bitrix, MSK);
        const walk = await reader.walk({}, () => Promise.resolve(), 10);
        expect(walk).toEqual({
            pages: 2,
            rows: 50,
            skipped: 1,
            complete: true,
        });
        expect(bitrix.calls[1]['>ID']).toBe(50);
    });

    it('ответ без realStatus (как снятый: только status и subStatus) — строка разобрана по STATUS из select', async () => {
        // Битрикс отдаёт только поля из select (ключи camelCase).
        const answer: Record<string, string | null> = {
            id: '7',
            groupId: String(GROUP),
            responsibleId: '12',
            status: '5',
            subStatus: '5',
            createdDate: '2026-12-01T10:00:00+03:00',
            deadline: '2026-12-20T18:00:00+03:00',
            closedDate: '2026-12-19T12:00:00+03:00',
            changedDate: '2026-12-19T12:00:00+03:00',
        };
        const upper = (key: string): string =>
            key.replace(/[A-Z]/g, letter => `_${letter}`).toUpperCase();
        const selects: string[][] = [];
        const bitrix = {
            task: {
                getList: (_filter?: unknown, select: string[] = []) => {
                    selects.push(select);
                    const task = Object.fromEntries(
                        Object.entries(answer).filter(([key]) =>
                            select.includes(upper(key)),
                        ),
                    );
                    return Promise.resolve({ result: { tasks: [task] } });
                },
            },
        };
        const reader = new KpiTaskStoreReader(bitrix, MSK);
        const pages: KpiTaskStorePage[] = [];
        const walk = await reader.walk(
            {},
            page => {
                pages.push(page);
                return Promise.resolve();
            },
            10,
        );
        expect(selects[0]).toEqual(
            expect.arrayContaining(['REAL_STATUS', 'STATUS']),
        );
        expect(selects[0]).not.toEqual(
            expect.arrayContaining(['TITLE', 'DESCRIPTION', 'UF_CRM_TASK']),
        );
        expect(walk.skipped).toBe(0);
        expect(pages[0].rows).toEqual([
            expect.objectContaining({ taskId: 7, status: 5 }),
        ]);
    });

    it('проверка ответа (лимит времени метода) — на каждую страницу; пауза — между страницами', async () => {
        const bitrix = new FakeTaskBitrix(rawTasks(60));
        const onResponse = jest.fn(() => Promise.resolve());
        const sleep = jest.fn(() => Promise.resolve());
        const reader = new KpiTaskStoreReader(bitrix, MSK, {
            onResponse,
            pagePauseMs: 300,
            sleep,
        });
        await reader.walk({}, () => Promise.resolve(), 10);
        expect(onResponse).toHaveBeenCalledTimes(2);
        expect(onResponse).toHaveBeenCalledWith(
            expect.objectContaining({ time: { operating: 0 } }),
        );
        expect(sleep).toHaveBeenCalledTimes(1);
        expect(sleep).toHaveBeenCalledWith(300);
    });

    it('по номерам: до 50 id на запрос, без фильтра группы; ненайденных нет в ответе', async () => {
        const ids = Array.from({ length: 75 }, (_, index) => index + 1);
        const bitrix = new FakeTaskBitrix(
            rawTasks(80, id => (id === 3 ? { groupId: '7' } : {})).filter(
                task => task.id !== '10',
            ),
        );
        const reader = new KpiTaskStoreReader(bitrix, MSK);
        const found = await reader.readByIds(ids);
        expect(
            bitrix.calls.map(call => (call['ID'] as number[]).length),
        ).toEqual([50, 25]);
        expect(bitrix.calls.every(call => call['GROUP_ID'] === undefined)).toBe(
            true,
        );
        expect(found.rows).toHaveLength(74);
        expect(found.rows.find(row => row.taskId === 3)?.groupId).toBe(7);
    });

    it('пустой список номеров — ни одного запроса', async () => {
        const bitrix = new FakeTaskBitrix([]);
        const reader = new KpiTaskStoreReader(bitrix, MSK);
        expect(await reader.readByIds([])).toEqual({ rows: [], skipped: 0 });
        expect(bitrix.calls).toHaveLength(0);
    });
});
