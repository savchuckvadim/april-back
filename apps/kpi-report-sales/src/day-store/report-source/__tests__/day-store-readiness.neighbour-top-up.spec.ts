import {
    KPI_DAY_SYNC_SOURCE,
    KPI_DAY_SYNC_STATUS,
    type KpiDaySyncSource,
    type KpiDaySyncState,
    type KpiDaySyncWrite,
} from '@lib/kpi-day-store';
import {
    DAY_STORE_LOCK_KIND,
    DAY_STORE_LOCK_PREFIX,
    DAY_STORE_LOCK_REPORT_WAIT_MS,
    type DayStoreLockKind,
} from '../../constants/day-store.const';
import { portalToday } from '../../lib/day-store-clock.util';
import { formatLockValue } from '../../lib/day-store-lock-value.util';
import {
    DAY_STORE_SYNC_OUTCOME,
    type DayStoreDayResult,
} from '../../lib/day-store-sync.types';
import {
    DayStoreTopUpRunner,
    type DayStoreTopUpSources,
    type DayStoreTopUpStep,
} from '../../lib/day-store-top-up.runner';
import {
    DAY_STORE_LOCK_RELEASE_SCRIPT,
    DayStoreLockService,
} from '../../services/day-store-lock.service';
import { DayStoreTopUpRegistry } from '../../services/day-store-top-up-registry.service';
import {
    DAY_STORE_REPORT_KIND,
    DayStoreReadinessGate,
    type DayStoreReportKind,
} from '../day-store-readiness.gate';

/**
 * Прод 16.12 (garantservisvoronezh): отчёт открывает записи и звонки
 * параллельно, дочитки берут один замок портала — вторая уходила в
 * Битрикс («идёт загрузка»). Здесь — настоящий замок (Redis в памяти),
 * настоящий ход дочитки и ворота готовности; Битрикс — шаг с задержкой.
 */
const DOMAIN = 'april-garant.bitrix24.ru';
/** Сколько «читает Битрикс» соседняя дочитка. */
const HOLD_MS = 50;

const sleep = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms));

/** Redis в памяти: SET NX, GET и Lua снятия/продления только своим токеном. */
class MemoryRedis {
    readonly values = new Map<string, string>();

    set(key: string, value: string): Promise<string | null> {
        if (this.values.has(key)) return Promise.resolve(null);
        this.values.set(key, value);
        return Promise.resolve('OK');
    }

    get(key: string): Promise<string | null> {
        return Promise.resolve(this.values.get(key) ?? null);
    }

    eval(
        script: string,
        _keys: number,
        key: string,
        token: string,
    ): Promise<number> {
        if (this.values.get(key) !== token) return Promise.resolve(0);
        if (script === DAY_STORE_LOCK_RELEASE_SCRIPT) this.values.delete(key);
        return Promise.resolve(1);
    }
}

/** Строки kpi_day_sync в памяти: попытка — updated_at, как в репозитории. */
class MemorySyncs {
    private readonly rows = new Map<string, KpiDaySyncState>();

    findDay(
        _portalId: bigint,
        day: string,
        source: KpiDaySyncSource,
    ): Promise<KpiDaySyncState | null> {
        return Promise.resolve(this.rows.get(`${day}|${source}`) ?? null);
    }

    latestSyncedAt(
        _portalId: bigint,
        source: KpiDaySyncSource,
    ): Promise<Date | null> {
        const times = this.syncedOf(source);
        return Promise.resolve(
            times.length ? new Date(Math.max(...times)) : null,
        );
    }

    earliestSyncedAt(
        _portalId: bigint,
        source: KpiDaySyncSource,
    ): Promise<Date | null> {
        const times = this.syncedOf(source);
        return Promise.resolve(
            times.length ? new Date(Math.min(...times)) : null,
        );
    }

    listRange(): Promise<KpiDaySyncState[]> {
        return Promise.resolve([]);
    }

    upsertDay(
        _portalId: bigint,
        day: string,
        source: KpiDaySyncSource,
        write: KpiDaySyncWrite,
    ): Promise<void> {
        this.rows.set(`${day}|${source}`, {
            day,
            source,
            status: write.status,
            rowsCount: write.rowsCount,
            syncedAt: write.syncedAt,
            attemptedAt: write.attemptedAt ?? write.syncedAt,
            closedAt: null,
            error: write.error,
            checkResult: null,
            emptyReadMark: null,
        });
        return Promise.resolve();
    }

    private syncedOf(source: KpiDaySyncSource): number[] {
        return [...this.rows.values()]
            .filter(row => row.source === source && row.syncedAt)
            .map(row => row.syncedAt?.getTime() ?? 0);
    }
}

const SOURCES: Record<DayStoreReportKind, DayStoreTopUpSources> = {
    events: {
        cursor: KPI_DAY_SYNC_SOURCE.topup,
        first: KPI_DAY_SYNC_SOURCE.events,
        error: KPI_DAY_SYNC_SOURCE.topupError,
    },
    calls: {
        cursor: KPI_DAY_SYNC_SOURCE.callsTopup,
        first: KPI_DAY_SYNC_SOURCE.calls,
        error: KPI_DAY_SYNC_SOURCE.callsTopupError,
    },
};

const LOCK_KINDS: Record<DayStoreReportKind, DayStoreLockKind> = {
    events: DAY_STORE_LOCK_KIND.topUp,
    calls: DAY_STORE_LOCK_KIND.callsTopUp,
};

const setup = () => {
    const redis = new MemoryRedis();
    const syncs = new MemorySyncs();
    const locks = new DayStoreLockService({
        getClient: () => redis,
    } as never);
    const logger = { error: jest.fn(), warn: jest.fn(), log: jest.fn() };
    const portals = { requirePortalId: () => Promise.resolve(1n) };
    const runner = new DayStoreTopUpRunner({ portals, syncs, locks, logger });
    /** Сколько раз дочитка ходила в «Битрикс», по источнику. */
    const reads: DayStoreReportKind[] = [];
    const step = (kind: DayStoreReportKind): DayStoreTopUpStep => ({
        title: kind,
        lockKind: LOCK_KINDS[kind],
        sources: SOURCES[kind],
        fullLoadToday: () => Promise.reject(new Error('курсор есть')),
        readAndWrite: async (run): Promise<DayStoreDayResult> => {
            reads.push(kind);
            await sleep(HOLD_MS);
            await syncs.upsertDay(
                run.portalId,
                run.today,
                SOURCES[kind].cursor,
                {
                    status: KPI_DAY_SYNC_STATUS.ok,
                    rowsCount: 1,
                    syncedAt: run.startedAt,
                    error: null,
                },
            );
            return {
                day: run.today,
                outcome: DAY_STORE_SYNC_OUTCOME.ok,
                rows: 1,
            };
        },
    });
    const topUpOf = (kind: DayStoreReportKind) => ({
        topUp: (domain: string, options: { noLockWait?: boolean }) =>
            runner.run(
                domain,
                step(kind),
                () => new Date(),
                options.noLockWait === true,
            ),
    });
    // Два воркера отчётов (у каждого свои дочитки в полёте), общий Redis и база.
    const gates = [0, 1].map(
        () =>
            new DayStoreReadinessGate(
                portals as never,
                syncs as never,
                new DayStoreTopUpRegistry(
                    topUpOf('events') as never,
                    topUpOf('calls') as never,
                ),
                locks,
            ),
    );
    const today = portalToday(DOMAIN, new Date());
    const prepare = (kind: DayStoreReportKind, worker = 0) =>
        gates[worker].prepare({
            domain: DOMAIN,
            kind,
            from: today,
            to: today,
            historyDays: 0,
            now: new Date(),
            asker: 'report',
        });
    return { redis, syncs, prepare, reads, today };
};

/**
 * Курсоры дочиток есть, последняя удачная — `minutesAgo` минут назад: 20 —
 * свежей нет (отчёт ждёт дочитку), 10 — свежая (дочитка в фоне).
 */
const seedCursors = async (
    syncs: MemorySyncs,
    today: string,
    minutesAgo = 20,
): Promise<void> => {
    const attemptedAt = new Date(Date.now() - minutesAgo * 60_000);
    for (const kind of [
        DAY_STORE_REPORT_KIND.events,
        DAY_STORE_REPORT_KIND.calls,
    ]) {
        await syncs.upsertDay(1n, today, SOURCES[kind].cursor, {
            status: KPI_DAY_SYNC_STATUS.ok,
            rowsCount: 1,
            syncedAt: attemptedAt,
            error: null,
        });
    }
};

describe('отчёт и соседняя дочитка под одним замком портала', () => {
    it('записи и звонки параллельно: обе дочитки дожидаются друг друга, ни одна не уходит в Битрикс', async () => {
        const { syncs, prepare, reads, today } = setup();
        await seedCursors(syncs, today);
        const [events, calls] = await Promise.all([
            prepare(DAY_STORE_REPORT_KIND.events),
            prepare(DAY_STORE_REPORT_KIND.calls),
        ]);
        expect(events).toEqual({ ready: true, portalId: 1n });
        expect(calls).toEqual({ ready: true, portalId: 1n });
        // Каждый источник дочитан один раз — по очереди, под замком.
        expect([...reads].sort()).toEqual(['calls', 'events']);
    });

    it('два отчёта по записям в одном воркере: второй берёт ту же дочитку, второй раз не читает', async () => {
        const { syncs, prepare, reads, today } = setup();
        await seedCursors(syncs, today);
        const [first, second] = await Promise.all([
            prepare(DAY_STORE_REPORT_KIND.events),
            prepare(DAY_STORE_REPORT_KIND.events),
        ]);
        expect(first).toEqual({ ready: true, portalId: 1n });
        expect(second).toEqual({ ready: true, portalId: 1n });
        expect(reads).toEqual(['events']);
    });

    it('два отчёта по записям в разных воркерах: второй ждёт замок и верит дочитке первого, второй раз не читает', async () => {
        const { syncs, prepare, reads, today } = setup();
        await seedCursors(syncs, today);
        const [first, second] = await Promise.all([
            prepare(DAY_STORE_REPORT_KIND.events, 0),
            prepare(DAY_STORE_REPORT_KIND.events, 1),
        ]);
        expect(first).toEqual({ ready: true, portalId: 1n });
        expect(second).toEqual({ ready: true, portalId: 1n });
        expect(reads).toEqual(['events']);
    });

    it('свежая удачная дочитка (10 минут назад) — отчёт сразу, дочитка в фоне для следующего', async () => {
        const { syncs, prepare, reads, today } = setup();
        await seedCursors(syncs, today, 10);
        const seeded = await syncs.findDay(1n, today, SOURCES.events.cursor);
        const started = Date.now();
        expect(await prepare(DAY_STORE_REPORT_KIND.events)).toEqual({
            ready: true,
            portalId: 1n,
        });
        // Отчёт ответил, пока дочитка ещё «читает Битрикс»: курсор прежний.
        expect(await syncs.findDay(1n, today, SOURCES.events.cursor)).toEqual(
            seeded,
        );
        await sleep(HOLD_MS * 4);
        expect(reads).toEqual(['events']);
        const after = await syncs.findDay(1n, today, SOURCES.events.cursor);
        expect(after?.attemptedAt?.getTime()).toBeGreaterThanOrEqual(started);
    });

    it('замок держит загрузка истории — сразу из Битрикса, без ожидания; в причине кто держит', async () => {
        const { redis, syncs, prepare, reads, today } = setup();
        await seedCursors(syncs, today);
        redis.values.set(
            `${DAY_STORE_LOCK_PREFIX}:${DOMAIN}`,
            formatLockValue(
                { kind: DAY_STORE_LOCK_KIND.backfill, startedAt: new Date() },
                'history-worker',
            ),
        );
        const started = Date.now();
        const result = await prepare(DAY_STORE_REPORT_KIND.calls);
        expect(Date.now() - started).toBeLessThan(
            DAY_STORE_LOCK_REPORT_WAIT_MS / 10,
        );
        expect(result).toEqual({
            ready: false,
            reason: expect.stringMatching(
                /^идёт загрузка \(загрузка истории, идёт \d+ с\)$/,
            ) as string,
        });
        expect(reads).toEqual([]);
    });

    it('свежая удачная дочитка (2 и 10 минут назад), но замок держит «Пересчитать» — записи и звонки из Битрикса', async () => {
        for (const minutesAgo of [2, 10]) {
            const { redis, syncs, prepare, reads, today } = setup();
            await seedCursors(syncs, today, minutesAgo);
            redis.values.set(
                `${DAY_STORE_LOCK_PREFIX}:${DOMAIN}`,
                formatLockValue(
                    { kind: DAY_STORE_LOCK_KIND.report, startedAt: new Date() },
                    'reread-worker',
                ),
            );
            const [events, calls] = await Promise.all([
                prepare(DAY_STORE_REPORT_KIND.events),
                prepare(DAY_STORE_REPORT_KIND.calls),
            ]);
            const reason = expect.stringMatching(
                /^идёт загрузка \(перечитка по «Пересчитать», идёт \d+ с\)$/,
            ) as string;
            expect(events).toEqual({ ready: false, reason });
            expect(calls).toEqual({ ready: false, reason });
            await sleep(HOLD_MS * 2);
            expect(reads).toEqual([]);
        }
    });
});
