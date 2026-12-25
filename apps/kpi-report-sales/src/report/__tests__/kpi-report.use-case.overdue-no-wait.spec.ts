import { Logger } from '@nestjs/common';
import { REPORT_TASK_STORE_MODE } from '@lib/portal-lib/store/app-settings';
import type { KpiTaskFactRow } from '@lib/kpi-task-store';
import type { KpiTaskStoreEntryDelta } from '../../task-store/services/task-store-entry-delta.service';
import {
    factRow,
    readySync,
    taskStoreFixture,
} from '../../task-store/source/__tests__/task-store-source.fixture';
import {
    countsOf,
    setupStoreDue,
    type StoreDueOptions,
} from './fixtures/store-due.fixture';
import { STORE_DUE_NOW } from './fixtures/memory-day-store.fixture';

/*
 * Решение владельца 25.12: первое открытие после простоя не ждёт свежие
 * задачи (дочитка на входе — до 15 с). «Просрочено (задачи)» показывается
 * сразу — прежним числом базы, с моментом, на который оно верно; итог —
 * после дочитки, со свежим.
 */
const TASKS = 'tasks_overdue';
/** База с утра: старше предела без дочитки (30 минут). */
const MORNING = new Date('2026-12-25T00:30:00Z');
const FRESH: KpiTaskStoreEntryDelta = {
    ok: true,
    deltaAt: STORE_DUE_NOW,
    reason: null,
};
const FAILED: KpiTaskStoreEntryDelta = {
    ok: false,
    deltaAt: null,
    reason: 'дочитка задач не уложилась в 15 с — досчитает сама',
};
const DUE_CODES = ['result_communication_due', 'call_due', 'presentation_due'];

const flush = (): Promise<void> =>
    new Promise(resolve => setImmediate(resolve));

const overdueTask = (taskId: number): KpiTaskFactRow =>
    factRow(taskId, { responsibleId: 1 });

/** Отчёт с колонкой задач из базы; дочитка на входе — под рукой теста. */
const setup = async (
    options: Pick<StoreDueOptions, 'readyFrom' | 'tasks'> & {
        deltaAt?: Date;
    } = {},
) => {
    const rows = [overdueTask(1)];
    const tasks = taskStoreFixture({
        mode: REPORT_TASK_STORE_MODE.on,
        sync: readySync({ deltaAt: options.deltaAt ?? MORNING }),
        rows,
    });
    let finish: (delta: KpiTaskStoreEntryDelta) => void = () => undefined;
    const delta = new Promise<KpiTaskStoreEntryDelta>(resolve => {
        finish = resolve;
    });
    tasks.entry.refresh.mockImplementation(() => delta);
    const run = await setupStoreDue({
        readyFrom: options.readyFrom,
        tasks: options.tasks,
        taskStore: tasks.source,
    });
    return { ...run, rows, finish, entry: tasks.entry };
};

describe('ReportKpiUseCase: «Просрочено (задачи)» не ждёт дочитку задач', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('после простоя: первые цифры сразу с прежним числом и его моментом, итог — со свежим', async () => {
        const run = await setup();

        const report = run.generate();
        await flush();

        expect(run.steps).toEqual(['partial']);
        const [first] = run.partials;
        expect(first).toMatchObject({
            dataAsOf: MORNING.toISOString(),
            pending: [],
        });
        expect(countsOf(first.report).get(TASKS)).toBe(1);
        expect(countsOf(first.report).get('call_done')).toBe(3);

        // Дочитка принесла ещё одну просроченную задачу.
        run.rows.push(overdueTask(2));
        run.finish(FRESH);

        expect(countsOf(await report).get(TASKS)).toBe(2);
        expect(run.steps).toEqual(['partial', 'ready']);
        expect(run.commandKeys()).toEqual([]);
    });

    it('база свежая (меньше 2 минут) — сразу итог: ни промежуточного, ни дочитки', async () => {
        const run = await setup({
            deltaAt: new Date(STORE_DUE_NOW.getTime() - 60_000),
        });

        expect(countsOf(await run.generate()).get(TASKS)).toBe(1);

        expect(run.steps).toEqual(['ready']);
        expect(run.entry.refresh).not.toHaveBeenCalled();
    });

    it('дочитка не удалась, база старше предела — прежнее число только в первых цифрах, итог — из Битрикса', async () => {
        const run = await setup({
            tasks: () => Promise.resolve(new Map([['1', 4]])),
        });

        const report = run.generate();
        await flush();
        expect(countsOf(run.partials[0].report).get(TASKS)).toBe(1);

        run.finish(FAILED);

        expect(countsOf(await report).get(TASKS)).toBe(4);
        expect(run.steps).toEqual(['partial', 'tasks', 'ready']);
    });

    it('«К исполнению» ещё из Битрикса: задачи дочитаны — вторые цифры уже со свежим числом', async () => {
        const run = await setup({ readyFrom: '2026-07-01' });

        const report = run.generate();
        await flush();
        expect(run.partials[0]).toMatchObject({
            dataAsOf: MORNING.toISOString(),
            pending: DUE_CODES,
        });

        run.rows.push(overdueTask(2));
        run.finish(FRESH);
        await report;

        expect(run.partials).toHaveLength(2);
        expect(run.partials[1]).toMatchObject({
            dataAsOf: null,
            pending: DUE_CODES,
        });
        expect(countsOf(run.partials[1].report).get(TASKS)).toBe(2);
        expect(run.steps[0]).toBe('partial');
        expect(run.steps[run.steps.length - 1]).toBe('ready');
    });

    it('клиент без промежуточных ответов — ждёт дочитку, как раньше', async () => {
        const run = await setup();

        const report = run.generate(false);
        await flush();
        expect(run.steps).toEqual([]);

        run.rows.push(overdueTask(2));
        run.finish(FRESH);

        expect(countsOf(await report).get(TASKS)).toBe(2);
        expect(run.steps).toEqual(['ready']);
    });
});
