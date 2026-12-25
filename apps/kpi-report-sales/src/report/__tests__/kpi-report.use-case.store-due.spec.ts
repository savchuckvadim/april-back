import { Logger } from '@nestjs/common';
import {
    KPI_CLOSED_PERIOD_TTL_SECONDS,
    KPI_RESULT_TTL_SECONDS,
} from '../constants/report-queue.const';
import type { KpiTasksOverdueCounts } from '../use-cases/kpi-report-extras.loader';
import { STORE_DUE_HISTORY_FROM } from './fixtures/memory-day-store.fixture';
import {
    BITRIX_CALLS_DONE,
    BITRIX_DUE_CALLS,
    BITRIX_DUE_PRESENTATIONS,
    countsOf,
    DUE_COMMAND_PREFIX,
    setupStoreDue,
    STORE_DUE_DOMAIN,
    STORE_DUE_FROM,
} from './fixtures/store-due.fixture';

/*
 * 25.12, Воронеж: период 01.09–31.12 в хранилище готов, но 28 дней июня —
 * нет, и весь отчёт считался из Битрикса 168 с. Теперь готовность периода и
 * истории до него — два ответа: события — из базы, из Битрикса — только «К
 * исполнению», после задач; первые цифры уходят без него.
 */
const DUE_CODES = ['result_communication_due', 'call_due', 'presentation_due'];
const TASKS = 'tasks_overdue';
/** Хранилище заполнено с 1 июля: 28 дней июня из истории не пройдены. */
const NO_HISTORY = { readyFrom: '2026-07-01' };

const flush = (): Promise<void> =>
    new Promise(resolve => setImmediate(resolve));

describe('ReportKpiUseCase: «К исполнению», когда истории до периода в хранилище нет', () => {
    let log: jest.SpyInstance;
    let warn: jest.SpyInstance;
    beforeEach(() => {
        log = jest
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined);
        warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('события — из базы, в Битрикс — только «К исполнению»; первый ответ без него, итог полный', async () => {
        const run = await setupStoreDue(NO_HISTORY);

        const counts = countsOf(await run.generate());

        // Из базы — 3 звонка (в Битриксе было бы 9).
        expect(counts.get('call_done')).toBe(3);
        expect(counts.get('call_due')).toBe(BITRIX_DUE_CALLS);
        expect(counts.get('presentation_due')).toBe(BITRIX_DUE_PRESENTATIONS);
        expect(counts.get('result_communication_due')).toBe(
            BITRIX_DUE_CALLS + BITRIX_DUE_PRESENTATIONS,
        );
        expect(run.commandKeys().length).toBeGreaterThan(0);
        expect(
            run
                .commandKeys()
                .filter(key => !key.startsWith(DUE_COMMAND_PREFIX)),
        ).toEqual([]);
        // Неполная история из базы не читается.
        expect(run.facts.findByPlanDays).not.toHaveBeenCalled();

        expect(run.partials).toHaveLength(1);
        const [first] = run.partials;
        expect(first).toMatchObject({ dataAsOf: null, pending: DUE_CODES });
        expect(countsOf(first.report).get('call_done')).toBe(3);
        // Первые цифры — до обращения к Битриксу, итог — один.
        expect(run.steps).toEqual(['partial', 'due', 'due', 'ready']);
        expect(run.useCase.computedFromStore()).toBe(true);
    });

    it('журнал: события из хранилища, «К исполнению» из Битрикса — сколько дней до периода не готово', async () => {
        const run = await setupStoreDue(NO_HISTORY);
        await run.generate();
        expect(log).toHaveBeenCalledWith(
            `[day-store report] ${STORE_DUE_DOMAIN} events 2026-09-01…2026-12-31: события из хранилища, «К исполнению» из Битрикса — нет готовых дней до периода: 28 (2026-06-03, 2026-06-04, 2026-06-05, …)`,
        );
    });

    it('история готова — в Битрикс не уходит ничего, ответ сразу итоговый', async () => {
        const run = await setupStoreDue();

        const counts = countsOf(await run.generate());

        expect(counts.get('call_done')).toBe(3);
        expect(counts.get('call_due')).toBe(2);
        expect(run.batches).toEqual([]);
        expect(run.partials).toEqual([]);
        expect(run.steps).toEqual(['ready']);
    });

    it('не готов сам период — весь отчёт из Битрикса, база не читается', async () => {
        const run = await setupStoreDue({ missingDays: ['2026-12-05'] });

        const counts = countsOf(await run.generate());

        expect(counts.get('call_done')).toBe(BITRIX_CALLS_DONE);
        expect(counts.get('call_due')).toBe(BITRIX_DUE_CALLS);
        expect(run.facts.findByEventDays).not.toHaveBeenCalled();
        expect(run.steps).toEqual(['events', 'due', 'due', 'ready']);
        expect(run.useCase.computedFromStore()).toBe(false);
    });

    it('«К исполнению» выключено — дни до периода не проверяются, Битрикса нет', async () => {
        const run = await setupStoreDue({
            readyFrom: STORE_DUE_FROM,
            dueEnabled: false,
        });

        const counts = countsOf(await run.generate());

        expect(run.syncs.listRange).toHaveBeenCalledTimes(1);
        expect(run.syncs.listRange).toHaveBeenCalledWith(
            1n,
            STORE_DUE_FROM,
            '2026-12-24',
            'events',
        );
        expect(counts.get('call_done')).toBe(3);
        expect(counts.has('call_due')).toBe(false);
        expect(run.steps).toEqual(['ready']);
    });

    it('включено — дни проверяются одним чтением, с 90 дней до периода', async () => {
        const run = await setupStoreDue(NO_HISTORY);
        await run.generate();
        expect(run.syncs.listRange).toHaveBeenCalledTimes(1);
        expect(run.syncs.listRange).toHaveBeenCalledWith(
            1n,
            STORE_DUE_HISTORY_FROM,
            '2026-12-24',
            'events',
        );
    });

    describe('вместе с «Просрочено (задачи)» из Битрикса — по очереди', () => {
        it('сначала задачи, потом «К исполнению»; между ними — ответ уже с задачами', async () => {
            let finish: (counts: KpiTasksOverdueCounts) => void = () =>
                undefined;
            const read = new Promise<KpiTasksOverdueCounts>(resolve => {
                finish = resolve;
            });
            const run = await setupStoreDue({
                ...NO_HISTORY,
                tasks: () => read,
            });

            const pending = run.generate();
            await flush();
            // Задачи читаются — «К исполнению» к порталу ещё не ходило.
            expect(run.steps).toEqual(['partial']);
            expect(run.partials[0].pending).toEqual([...DUE_CODES, TASKS]);
            expect(run.batches).toEqual([]);

            finish(new Map([['1', 4]]));
            const counts = countsOf(await pending);

            expect(run.steps).toEqual([
                'partial',
                'tasks',
                'partial',
                'due',
                'due',
                'ready',
            ]);
            expect(run.partials[1].pending).toEqual(DUE_CODES);
            expect(countsOf(run.partials[1].report).get(TASKS)).toBe(4);
            expect(counts.get(TASKS)).toBe(4);
            expect(counts.get('call_due')).toBe(BITRIX_DUE_CALLS);
        });
    });

    describe('сбой «К исполнению» — как сбой «Просрочено (задачи)»', () => {
        it('готовые события остаются первыми цифрами, итог — путём Битрикса', async () => {
            const run = await setupStoreDue({
                ...NO_HISTORY,
                dueAnswer: attempt =>
                    attempt === 1
                        ? { drop: true }
                        : { rows: [{ ID: '1', PROPERTY_101: '21' }] },
            });

            const counts = countsOf(await run.generate());

            expect(countsOf(run.partials[0].report).get('call_done')).toBe(3);
            expect(run.steps).toEqual([
                'partial',
                'due',
                'events',
                'due',
                'ready',
            ]);
            expect(counts.get('call_due')).toBe(1);
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining(
                    'отчёт из хранилища не посчитан — из Битрикса',
                ),
            );
        });

        it('не ответило и во второй раз — ошибка расчёта, но нулей вместо чисел в кэше нет: лежит ответ с событиями', async () => {
            const run = await setupStoreDue({
                ...NO_HISTORY,
                dueAnswer: () => ({ drop: true }),
            });

            await expect(run.generate()).rejects.toThrow();

            expect(run.writes.map(write => write.data.status)).toEqual([
                'partial',
            ]);
            expect(run.partials[0].pending).toEqual(DUE_CODES);
        });
    });

    describe('срок в кэше закрытого периода', () => {
        const period = { from: '2026-10-01', to: '2026-10-31' };
        const readyTtl = (
            writes: { data: { status: string }; ttlSeconds: number }[],
        ) => writes.find(write => write.data.status === 'ready')?.ttlSeconds;

        it('«К исполнению» из Битрикса — долгий, как у отчёта из Битрикса', async () => {
            const run = await setupStoreDue({
                period,
                readyFrom: '2026-10-01',
            });
            await run.generate();
            expect(readyTtl(run.writes)).toBe(KPI_CLOSED_PERIOD_TTL_SECONDS);
        });

        it('всё из хранилища — короткий буфер', async () => {
            const run = await setupStoreDue({ period });
            await run.generate();
            expect(readyTtl(run.writes)).toBe(KPI_RESULT_TTL_SECONDS);
        });
    });
});
