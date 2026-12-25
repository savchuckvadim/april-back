import { REPORT_TASK_STORE_MODE } from '@lib/portal-lib/store/app-settings';
import {
    KPI_TASK_STORE_CONSUMER,
    KPI_TASK_STORE_REFRESH,
} from '../task-store-source.const';
import {
    factRow,
    readySync,
    taskStoreFixture,
    type TaskStoreFixtureOptions,
} from './task-store-source.fixture';

/*
 * Число базы до дочитки на входе — для первых цифр отчёта (решение
 * владельца 25.12: «Просрочено (задачи)» показать сразу, свежих задач не
 * ждать). Дочитку этот путь не запускает и не ждёт, решение счёта о базе не
 * меняет; показывать нечего — null, без исключений.
 */
const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const NOW = new Date('2026-12-23T07:00:00Z');
/** База с вечера: дочитка на входе нужна. */
const YESTERDAY_EVENING = new Date('2026-12-22T15:05:00Z');
const ON = REPORT_TASK_STORE_MODE.on;

const runOf = (options: TaskStoreFixtureOptions) => {
    const store = taskStoreFixture({
        mode: ON,
        rows: [factRow(1), factRow(2)],
        sync: readySync({ deltaAt: YESTERDAY_EVENING }),
        ...options,
    });
    const run = store.source.begin({
        domain: DOMAIN,
        groupId: 89,
        refresh: KPI_TASK_STORE_REFRESH.auto,
        now: NOW,
    });
    const before = () =>
        run.beforeRefresh(async reads => (await reads.rows([7], [{}])).length);
    return { ...store, run, before };
};

describe('KpiTaskStoreRun.beforeRefresh', () => {
    it('база старше 2 минут — число как есть и его момент, дочитка не запускается', async () => {
        const { before, entry, lines } = runOf({});

        expect(await before()).toEqual({ value: 2, asOf: YESTERDAY_EVENING });
        expect(entry.refresh).not.toHaveBeenCalled();
        expect(lines()).toEqual([]);
    });

    it('итог после него — как раньше: с дочиткой на входе; строка загрузки читается один раз', async () => {
        const { run, before, entry, syncs } = runOf({});

        await before();
        const { source } = await run.compute(
            KPI_TASK_STORE_CONSUMER.reportOverdue,
            {
                period: '2026-12-01…2026-12-31',
                bitrix: () => Promise.resolve(0),
                store: () => Promise.resolve(1),
            },
        );

        expect(source).toBe('база');
        expect(entry.refresh).toHaveBeenCalledTimes(1);
        expect(syncs.find).toHaveBeenCalledTimes(1);
    });

    it.each<[string, TaskStoreFixtureOptions]>([
        ['режим off', { mode: REPORT_TASK_STORE_MODE.off }],
        [
            'shadow — число людям из Битрикса',
            { mode: REPORT_TASK_STORE_MODE.shadow },
        ],
        ['база свежая — итог ответит сразу', { sync: readySync() }],
        ['база ещё не загружалась', { sync: null }],
        [
            'в базе другая группа обзвона',
            { sync: readySync({ groupId: 41, deltaAt: YESTERDAY_EVENING }) },
        ],
        [
            'курсор дочитки сброшен',
            {
                sync: readySync({
                    cursorChangedAt: null,
                    deltaAt: YESTERDAY_EVENING,
                }),
            },
        ],
        ['момент базы неизвестен', { sync: readySync({ deltaAt: null }) }],
        [
            'строки базы не прочитались',
            { factsError: new Error('Connection lost') },
        ],
        [
            'строка загрузки не прочиталась',
            { syncError: new Error('Connection lost') },
        ],
    ])('%s — null, без исключения', async (_name, options) => {
        const { before, entry } = runOf(options);

        expect(await before()).toBeNull();
        expect(entry.refresh).not.toHaveBeenCalled();
    });
});
