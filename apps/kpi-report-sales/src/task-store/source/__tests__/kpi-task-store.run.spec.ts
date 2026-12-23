import { Prisma } from 'generated/prisma';
import { KPI_TASK_STORE_SCHEMA_MISSING_MESSAGE } from '@lib/kpi-task-store';
import { REPORT_TASK_STORE_MODE } from '@lib/portal-lib/store/app-settings';
import {
    KPI_TASK_STORE_CONSUMER,
    KPI_TASK_STORE_REFRESH,
    type KpiTaskStoreRefresh,
} from '../task-store-source.const';
import type { KpiTaskStoreCompute } from '../task-store-source.types';
import { compareTaskStoreCounts } from '../task-store-check.util';
import {
    factRow,
    readySync,
    taskStoreFixture,
    type TaskStoreFixtureOptions,
} from './task-store-source.fixture';

const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const NOW = new Date('2026-12-23T07:00:00Z');
const CONSUMER = KPI_TASK_STORE_CONSUMER.reportOverdue;
const minutesAgo = (minutes: number) =>
    new Date(NOW.getTime() - minutes * 60_000);

/** Счёт «сотрудник 7 → задач»: Битрикс — 4, база — строки сотрудника. */
const setup = (
    options: TaskStoreFixtureOptions & { refresh?: KpiTaskStoreRefresh } = {},
) => {
    const store = taskStoreFixture({
        rows: [factRow(1), factRow(2), factRow(3)],
        ...options,
    });
    const order: string[] = [];
    const bitrix = jest.fn(() => {
        order.push('bitrix');
        return Promise.resolve(new Map([['7', 4]]));
    });
    const spec: KpiTaskStoreCompute<Map<string, number>> = {
        period: '2026-12-01…2026-12-31',
        bitrix,
        store: async reads => {
            order.push('store');
            const counts = await reads.counts([7], [{}]);
            return new Map([['7', counts.get(7) ?? 0]]);
        },
        check: (left, right) =>
            compareTaskStoreCounts(left, right, { userIds: ['7'] }),
    };
    const run = store.source.begin({
        domain: DOMAIN,
        groupId: 89,
        refresh: options.refresh ?? KPI_TASK_STORE_REFRESH.auto,
        now: NOW,
    });
    return { ...store, run, spec, bitrix, order };
};

const prismaError = (code: string) =>
    new Prisma.PrismaClientKnownRequestError('нет таблицы', {
        code,
        clientVersion: 'test',
    });

describe('KpiTaskStoreRun: можно ли брать базу задач', () => {
    it('режим off — прежний путь, к таблицам задач ни одного обращения, без строк журнала', async () => {
        const { run, spec, syncs, facts, entry, lines } = setup();
        expect(await run.compute(CONSUMER, spec)).toEqual({
            value: new Map([['7', 4]]),
            source: 'Битрикс',
        });
        expect(syncs.find).not.toHaveBeenCalled();
        expect(facts.findInRanges).not.toHaveBeenCalled();
        expect(facts.countByResponsible).not.toHaveBeenCalled();
        expect(entry.refresh).not.toHaveBeenCalled();
        expect(lines()).toEqual([]);
    });

    it('режим on, база свежая (дочитка 30 с назад) — число из базы без дочитки на входе', async () => {
        const { run, spec, entry, bitrix } = setup({
            mode: REPORT_TASK_STORE_MODE.on,
        });
        expect(await run.compute(CONSUMER, spec)).toEqual({
            value: new Map([['7', 3]]),
            source: 'база',
        });
        expect(entry.refresh).not.toHaveBeenCalled();
        expect(bitrix).not.toHaveBeenCalled();
    });

    it('база старше 2 минут — короткая дочитка на входе, затем база', async () => {
        const { run, spec, entry } = setup({
            mode: REPORT_TASK_STORE_MODE.on,
            sync: readySync({ deltaAt: minutesAgo(10) }),
        });
        expect((await run.compute(CONSUMER, spec)).source).toBe('база');
        expect(entry.refresh).toHaveBeenCalledWith(DOMAIN);
    });

    it('«Пересчитать» — дочитка даже у свежей базы; одно решение на весь счёт', async () => {
        const { run, spec, entry, syncs } = setup({
            mode: REPORT_TASK_STORE_MODE.on,
            refresh: KPI_TASK_STORE_REFRESH.force,
        });
        await run.compute(CONSUMER, spec);
        await run.compute(KPI_TASK_STORE_CONSUMER.digestOverdue, spec);
        expect(entry.refresh).toHaveBeenCalledTimes(1);
        expect(syncs.find).toHaveBeenCalledTimes(1);
    });

    it('дочитка не удалась, база не старше предела (10 мин < 30) — берём базу с предупреждением', async () => {
        const { run, spec, lines } = setup({
            mode: REPORT_TASK_STORE_MODE.on,
            sync: readySync({ deltaAt: minutesAgo(10) }),
            entry: {
                ok: false,
                deltaAt: null,
                reason: 'замок хранилища задач занят: перечитка открытых',
            },
        });
        expect((await run.compute(CONSUMER, spec)).source).toBe('база');
        expect(lines()).toEqual([
            `[task-store] ${DOMAIN}: дочитка задач на входе не удалась (замок хранилища задач занят: перечитка открытых) — берём база на ${minutesAgo(10).toISOString()} (10 мин назад)`,
        ]);
    });

    it('база не свежая и дочитка не удалась — прежний путь с причиной', async () => {
        const { run, spec, bitrix, facts, lines } = setup({
            mode: REPORT_TASK_STORE_MODE.on,
            sync: readySync({
                deltaAt: minutesAgo(120),
                fullLoadedAt: minutesAgo(400),
            }),
            entry: { ok: false, deltaAt: null, reason: 'ошибка Битрикса' },
        });
        expect((await run.compute(CONSUMER, spec)).source).toBe('Битрикс');
        expect(bitrix).toHaveBeenCalledTimes(1);
        expect(facts.countByResponsible).not.toHaveBeenCalled();
        expect(lines()).toEqual([
            `[task-store] ${DOMAIN} ${CONSUMER}: считаем из Битрикса — дочитка задач на входе не удалась (ошибка Битрикса), база на ${minutesAgo(120).toISOString()} (120 мин назад) — старше предела`,
        ]);
    });

    it('курсор отстал — и фон (refresh none), и «Пересчитать» сразу прежним путём, без 15-секундной дочитки', async () => {
        for (const refresh of [
            KPI_TASK_STORE_REFRESH.none,
            KPI_TASK_STORE_REFRESH.force,
        ]) {
            const { run, spec, entry } = setup({
                mode: REPORT_TASK_STORE_MODE.on,
                refresh,
                sync: readySync({ cursorChangedAt: null }),
            });
            expect((await run.compute(CONSUMER, spec)).source).toBe('Битрикс');
            expect(entry.refresh).not.toHaveBeenCalled();
        }
    });

    it('свежесть — delta_at, а не конец полной перечитки: полная минуту назад, delta_at (её начало) 20 мин назад — дочитка на входе', async () => {
        const { run, spec, entry } = setup({
            mode: REPORT_TASK_STORE_MODE.on,
            sync: readySync({
                fullLoadedAt: minutesAgo(1),
                deltaAt: minutesAgo(20),
            }),
        });
        expect((await run.compute(CONSUMER, spec)).source).toBe('база');
        expect(entry.refresh).toHaveBeenCalledWith(DOMAIN);
    });

    it('предел без дочитки — max(2 × интервал, 30 мин): интервал 60 — база 90 мин назад ещё годится', async () => {
        const { run, spec } = setup({
            mode: REPORT_TASK_STORE_MODE.on,
            intervalMin: 60,
            sync: readySync({ deltaAt: minutesAgo(90) }),
            entry: { ok: false, deltaAt: null, reason: 'не уложилась' },
        });
        expect((await run.compute(CONSUMER, spec)).source).toBe('база');
    });

    it.each([
        [
            'строки загрузки нет',
            null,
            'задачи портала в базу ещё не загружались',
        ],
        [
            'полной загрузки нет',
            readySync({ fullLoadedAt: null }),
            'полной загрузки задач ещё не было',
        ],
        [
            'полная старше 8 суток',
            readySync({ fullLoadedAt: minutesAgo(9 * 24 * 60) }),
            'полная перечитка задач была 9 сут. назад (верим не дольше 8 сут.)',
        ],
        [
            'другая группа обзвона',
            readySync({ groupId: 41 }),
            'в базе задачи другой группы обзвона (41, сейчас 89) — ждём полную перечитку',
        ],
        [
            'курсор дочитки отстал (упёрлась в предохранитель)',
            readySync({ cursorChangedAt: null, deltaAt: minutesAgo(40) }),
            'дочитка задач упёрлась в предохранитель страниц — до ночной полной перечитки считаем из Битрикса',
        ],
    ])(
        '%s — прежний путь с причиной, без дочитки на входе',
        async (_name, sync, reason) => {
            const { run, spec, entry, lines } = setup({
                mode: REPORT_TASK_STORE_MODE.on,
                sync,
            });
            expect((await run.compute(CONSUMER, spec)).source).toBe('Битрикс');
            expect(entry.refresh).not.toHaveBeenCalled();
            expect(lines()).toEqual([
                `[task-store] ${DOMAIN} ${CONSUMER}: считаем из Битрикса — ${reason}`,
            ]);
        },
    );

    it('нет таблиц (Prisma P2021) — отчёт не падает: прежний путь с понятной причиной', async () => {
        const { run, spec, lines } = setup({
            mode: REPORT_TASK_STORE_MODE.on,
            syncError: prismaError('P2021'),
        });
        expect((await run.compute(CONSUMER, spec)).value).toEqual(
            new Map([['7', 4]]),
        );
        expect(lines()).toEqual([
            `[task-store] ${DOMAIN} ${CONSUMER}: считаем из Битрикса — база задач недоступна — ${KPI_TASK_STORE_SCHEMA_MISSING_MESSAGE}`,
        ]);
    });

    it('режим on, база не прочиталась — прежний путь, исключение наружу не уходит', async () => {
        const { run, spec, lines } = setup({
            mode: REPORT_TASK_STORE_MODE.on,
            factsError: new Error('Too many connections'),
        });
        expect(await run.compute(CONSUMER, spec)).toEqual({
            value: new Map([['7', 4]]),
            source: 'Битрикс',
        });
        expect(lines()).toEqual([
            `[task-store] ${DOMAIN} ${CONSUMER}: считаем из Битрикса — база задач не прочиталась — Too many connections`,
        ]);
    });

    it('настройки не прочитались — как off, без обращений к базе', async () => {
        const { run, spec, settings, syncs } = setup();
        settings.forDomain.mockRejectedValueOnce(new Error('redis'));
        expect((await run.compute(CONSUMER, spec)).source).toBe('Битрикс');
        expect(syncs.find).not.toHaveBeenCalled();
    });

    it('фон (refresh none): без дочитки; база старше предела — прежний путь', async () => {
        const fresh = setup({
            mode: REPORT_TASK_STORE_MODE.on,
            refresh: KPI_TASK_STORE_REFRESH.none,
            sync: readySync({ deltaAt: minutesAgo(20) }),
        });
        expect((await fresh.run.compute(CONSUMER, fresh.spec)).source).toBe(
            'база',
        );
        const stale = setup({
            mode: REPORT_TASK_STORE_MODE.on,
            refresh: KPI_TASK_STORE_REFRESH.none,
            sync: readySync({
                deltaAt: minutesAgo(45),
                fullLoadedAt: minutesAgo(600),
            }),
        });
        expect((await stale.run.compute(CONSUMER, stale.spec)).source).toBe(
            'Битрикс',
        );
        expect(fresh.entry.refresh).not.toHaveBeenCalled();
        expect(stale.entry.refresh).not.toHaveBeenCalled();
    });
});

describe('KpiTaskStoreRun: режим shadow (сверка)', () => {
    it('отдаёт Битрикс, база читается первой, расхождение — строкой [task-store check]', async () => {
        const { run, spec, order, lines } = setup({
            mode: REPORT_TASK_STORE_MODE.shadow,
        });
        expect(await run.compute(CONSUMER, spec)).toEqual({
            value: new Map([['7', 4]]),
            source: 'Битрикс',
        });
        expect(order).toEqual(['store', 'bitrix']);
        expect(lines()).toEqual([
            `[task-store check] ${DOMAIN} ${CONSUMER} 2026-12-01…2026-12-31: совпало 0, расхождений 1, пример: сотрудник 7 — Битрикс 4 → база 3; база на 2026-12-23T06:59:30.000Z (1 мин назад)`,
        ]);
    });

    it('число Битрикса не живое (кэш закрытых месяцев) — «сверки нет» с причиной, без расхождений', async () => {
        const { run, spec, lines } = setup({
            mode: REPORT_TASK_STORE_MODE.shadow,
        });
        spec.check = () => ({ unchecked: 'число Битрикса из кэша' });
        expect((await run.compute(CONSUMER, spec)).source).toBe('Битрикс');
        expect(lines()).toEqual([
            `[task-store check] ${DOMAIN} ${CONSUMER} 2026-12-01…2026-12-31: сверки нет — число Битрикса из кэша`,
        ]);
    });

    it('база не прочиталась — Битрикс как есть, предупреждение без сверки', async () => {
        const { run, spec, lines } = setup({
            mode: REPORT_TASK_STORE_MODE.shadow,
            factsError: new Error('timeout'),
        });
        expect((await run.compute(CONSUMER, spec)).value).toEqual(
            new Map([['7', 4]]),
        );
        expect(lines()).toEqual([
            `[task-store] ${DOMAIN} ${CONSUMER}: сверки нет — база задач не прочиталась: timeout`,
        ]);
    });

    it('ошибка Битрикса прежнего пути уходит наружу, как раньше', async () => {
        const { run, spec, bitrix } = setup({
            mode: REPORT_TASK_STORE_MODE.shadow,
        });
        bitrix.mockRejectedValueOnce(new Error('QUERY_LIMIT_EXCEEDED'));
        await expect(run.compute(CONSUMER, spec)).rejects.toThrow(
            'QUERY_LIMIT_EXCEEDED',
        );
    });
});
