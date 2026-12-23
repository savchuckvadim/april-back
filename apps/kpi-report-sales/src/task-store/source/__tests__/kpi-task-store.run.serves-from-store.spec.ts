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
 * «Возьмёт ли счёт число из базы» — то же решение, что у `compute`, одно на
 * счёт (отчёт по частям по нему решает, держит ли колонка задач первые
 * цифры): только режим `on` и готовая база.
 */
const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const NOW = new Date('2026-12-23T07:00:00Z');

const runOf = (options: TaskStoreFixtureOptions) => {
    const store = taskStoreFixture({ rows: [factRow(1)], ...options });
    const run = store.source.begin({
        domain: DOMAIN,
        groupId: 89,
        refresh: KPI_TASK_STORE_REFRESH.auto,
        now: NOW,
    });
    return { ...store, run };
};

describe('KpiTaskStoreRun.servesFromStore', () => {
    it.each([
        ['on, база готова', { mode: REPORT_TASK_STORE_MODE.on }, true],
        [
            'shadow — число людям из Битрикса',
            { mode: REPORT_TASK_STORE_MODE.shadow },
            false,
        ],
        ['off', { mode: REPORT_TASK_STORE_MODE.off }, false],
        [
            'on, база ещё не загружалась',
            { mode: REPORT_TASK_STORE_MODE.on, sync: null },
            false,
        ],
        [
            'on, в базе другая группа обзвона',
            {
                mode: REPORT_TASK_STORE_MODE.on,
                sync: readySync({ groupId: 41 }),
            },
            false,
        ],
    ])('%s', async (_name, options, expected) => {
        expect(await runOf(options).run.servesFromStore()).toBe(expected);
    });

    it('режим не on — ответ сразу: ни строки загрузки, ни дочитки задач на входе', async () => {
        const { run, syncs, entry } = runOf({
            mode: REPORT_TASK_STORE_MODE.shadow,
            // База старше 2 минут: решению счёта нужна была бы дочитка на входе.
            sync: readySync({ deltaAt: new Date('2026-12-23T06:40:00Z') }),
        });

        expect(await run.servesFromStore()).toBe(false);
        expect(syncs.find).not.toHaveBeenCalled();
        expect(entry.refresh).not.toHaveBeenCalled();
    });

    it('решение одно на счёт: после него compute базу заново не проверяет', async () => {
        const { run, syncs, settings } = runOf({
            mode: REPORT_TASK_STORE_MODE.on,
        });

        expect(await run.servesFromStore()).toBe(true);
        await run.compute(KPI_TASK_STORE_CONSUMER.reportOverdue, {
            period: '2026-12-01…2026-12-31',
            bitrix: () => Promise.resolve(0),
            store: () => Promise.resolve(1),
        });

        expect(settings.forDomain).toHaveBeenCalledTimes(1);
        expect(syncs.find).toHaveBeenCalledTimes(1);
    });
});
