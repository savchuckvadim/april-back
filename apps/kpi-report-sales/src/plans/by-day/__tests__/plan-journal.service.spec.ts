import { Logger } from '@nestjs/common';
import {
    PLAN_INDICATOR_CODES,
    PLAN_PERIOD_TYPE,
} from '../../constants/plan-indicators.const';
import { PLAN_MIRROR_LOCK_TTL_MS } from '../constants/plan-days.const';
import type { PlanJournalRecord } from '../domain/plan-journal.util';
import type { PlanNormDraft } from '../domain/plan-legacy.util';
import type { PlanNormRecord } from '../domain/plan-days.types';
import {
    PlanJournalRowGoneError,
    type PlanJournalRow,
} from '../services/plan-journal.repository';
import { PlanJournalService } from '../services/plan-journal.service';

const DOMAIN = 'alfacentr.bitrix24.ru';
const CALLS = PLAN_INDICATOR_CODES.calls_done;

const record = (
    value: number | null,
    userId = 25,
    savedAt = '2026-12-10T09:00:00.000Z',
): PlanJournalRecord => ({
    savedAt,
    savedBy: 447,
    entries: [
        { userId, code: CALLS, value, periodType: PLAN_PERIOD_TYPE.month },
    ],
});

/**
 * База в памяти: строки журнала и нормы; apply — «транзакция»: нормы и
 * удаление строк вместе (упавшая строка — ни норм, ни удаления).
 */
function memoryStore(
    rows: PlanJournalRow[],
    existing: PlanNormRecord[] = [],
    failRow?: bigint,
    goneRow?: bigint,
) {
    const state = { rows: [...rows], norms: [...existing] };
    const journal = {
        append: jest.fn(
            (_portal: bigint, _domain: string, value: PlanJournalRecord) => {
                state.rows.push({
                    id: BigInt(state.rows.length + 100),
                    record: value,
                });
                return Promise.resolve();
            },
        ),
        hasPending: jest.fn(() => Promise.resolve(state.rows.length > 0)),
        list: jest.fn(() => Promise.resolve([...state.rows])),
        apply: jest.fn(
            (
                _portal: bigint,
                drafts: readonly PlanNormDraft[],
                rowIds: readonly bigint[],
            ) => {
                if (failRow !== undefined && rowIds.includes(failRow)) {
                    return Promise.reject(new Error('deadlock'));
                }
                if (goneRow !== undefined && rowIds.includes(goneRow)) {
                    state.rows = state.rows.filter(
                        row => !rowIds.includes(row.id),
                    );
                    return Promise.reject(new PlanJournalRowGoneError(rowIds));
                }
                state.norms.push(
                    ...drafts.map((draft, index) => ({
                        ...draft,
                        id: `db-${state.norms.length + index}`,
                        createdAt: draft.createdAt ?? 0,
                    })),
                );
                state.rows = state.rows.filter(row => !rowIds.includes(row.id));
                return Promise.resolve(drafts.length);
            },
        ),
    };
    const repository = {
        listNorms: jest.fn(() => Promise.resolve([...state.norms])),
    };
    return { state, journal, repository };
}

function makeService(
    rows: PlanJournalRow[],
    options: {
        lock?: boolean;
        norms?: PlanNormRecord[];
        failRow?: bigint;
        goneRow?: bigint;
    } = {},
) {
    const store = memoryStore(
        rows,
        options.norms,
        options.failRow,
        options.goneRow,
    );
    const config = {
        getConfig: jest.fn().mockResolvedValue({
            version: 1,
            indicators: [
                {
                    code: CALLS,
                    enabled: true,
                    customName: null,
                    periodType: PLAN_PERIOD_TYPE.quarter,
                },
            ],
        }),
    };
    const locks = {
        acquire: jest
            .fn()
            .mockResolvedValue(
                options.lock === false ? null : { key: 'k', token: 't' },
            ),
        release: jest.fn().mockResolvedValue(undefined),
    };
    const cache = { invalidate: jest.fn().mockResolvedValue(undefined) };
    const service = new PlanJournalService(
        store.journal as never,
        store.repository as never,
        config as never,
        locks as never,
        cache as never,
    );
    const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    return { service, store, locks, cache, warn };
}

describe('PlanJournalService — журнал старых сохранений', () => {
    afterEach(() => jest.restoreAllMocks());

    it('запись: одно сохранение — одна строка с периодом на момент сохранения и автором', async () => {
        const mocks = makeService([]);
        const savedAt = new Date('2026-12-10T09:00:00.000Z');

        await mocks.service.record(
            DOMAIN,
            7n,
            [{ userId: 25, code: CALLS, value: 0 }],
            447,
            savedAt,
        );
        await mocks.service.record(DOMAIN, 7n, [], 447, savedAt);

        expect(mocks.store.journal.append).toHaveBeenCalledTimes(1);
        expect(mocks.store.journal.append).toHaveBeenCalledWith(7n, DOMAIN, {
            savedAt: savedAt.toISOString(),
            savedBy: 447,
            entries: [
                {
                    userId: 25,
                    code: CALLS,
                    value: 0,
                    periodType: PLAN_PERIOD_TYPE.quarter,
                },
            ],
        });
    });

    it('применение под замком зеркала (одна попытка, без ожидания): нормы строки и её удаление одной операцией, кэш сброшен, замок снят', async () => {
        const mocks = makeService([{ id: 1n, record: record(30) }]);

        await expect(mocks.service.applyPending(DOMAIN, 7n)).resolves.toBe(1);

        expect(mocks.locks.acquire).toHaveBeenCalledTimes(1);
        expect(mocks.locks.acquire).toHaveBeenCalledWith(
            `kpi-plans:mirror-lock:${DOMAIN}`,
            PLAN_MIRROR_LOCK_TTL_MS,
        );
        expect(mocks.store.journal.apply).toHaveBeenCalledWith(
            7n,
            [
                expect.objectContaining({
                    userId: 25,
                    unit: 'month',
                    value: 30,
                    validFrom: '2026-12-01',
                }),
            ],
            [1n],
            expect.any(Date),
        );
        expect(mocks.store.state.rows).toEqual([]);
        expect(mocks.cache.invalidate).toHaveBeenCalledWith(DOMAIN);
        expect(mocks.locks.release).toHaveBeenCalled();
    });

    it('замок ключом от нормализованного домена', async () => {
        const mocks = makeService([{ id: 1n, record: record(30) }]);

        await mocks.service.applyPending(' AlfaCentr.Bitrix24.RU ', 7n);

        expect(mocks.locks.acquire).toHaveBeenCalledWith(
            `kpi-plans:mirror-lock:${DOMAIN}`,
            PLAN_MIRROR_LOCK_TTL_MS,
        );
    });

    it('повтор применения не создаёт дублей: строки уже очищены — ничего; та же запись снова — норма уже действует', async () => {
        const mocks = makeService([{ id: 1n, record: record(30) }]);

        await mocks.service.applyPending(DOMAIN, 7n);
        await expect(mocks.service.applyPending(DOMAIN, 7n)).resolves.toBe(0);
        expect(mocks.store.state.norms).toHaveLength(1);

        // Повтор сохранения тем же значением — новая строка журнала.
        mocks.store.state.rows.push({ id: 2n, record: record(30) });
        await mocks.service.applyPending(DOMAIN, 7n);
        expect(mocks.store.state.norms).toHaveLength(1);
        expect(mocks.store.state.rows).toEqual([]);
    });

    it('норма руководителя, созданная после сохранения, не откатывается: новая версия журнала старше неё', async () => {
        const manager: PlanNormRecord = {
            id: 'manager',
            userId: 25,
            code: CALLS,
            unit: 'month',
            value: 50,
            validFrom: '2026-12-01',
            createdAt: Date.parse('2026-12-12T10:00:00.000Z'),
            createdBy: 9,
        };
        const mocks = makeService([{ id: 1n, record: record(30) }], {
            norms: [manager],
        });

        await mocks.service.applyPending(DOMAIN, 7n);

        const created = mocks.store.state.norms.find(
            item => item.id !== 'manager',
        );
        expect(created?.createdAt).toBe(Date.parse('2026-12-10T09:00:00.000Z'));
        expect(created!.createdAt).toBeLessThan(manager.createdAt);
    });

    it('журнал пуст — ни замка, ни базы норм', async () => {
        const mocks = makeService([]);

        await expect(mocks.service.applyPending(DOMAIN, 7n)).resolves.toBe(0);
        expect(mocks.locks.acquire).not.toHaveBeenCalled();
        expect(mocks.store.repository.listNorms).not.toHaveBeenCalled();
    });

    it('замок зеркала занят — без ожидания: журнал остаётся (применит задача зеркала)', async () => {
        const mocks = makeService([{ id: 1n, record: record(30) }], {
            lock: false,
        });

        await expect(
            mocks.service.applyPending(DOMAIN, 7n),
        ).resolves.toBeNull();
        expect(mocks.locks.acquire).toHaveBeenCalledTimes(1);
        expect(mocks.store.journal.apply).not.toHaveBeenCalled();
        expect(mocks.store.state.rows).toHaveLength(1);
    });

    it('битая строка удаляется без применения, остальные применяются по одной', async () => {
        const mocks = makeService([
            { id: 1n, record: null },
            { id: 2n, record: record(30) },
        ]);

        await mocks.service.applyHeld(DOMAIN, 7n);

        expect(mocks.store.journal.apply).toHaveBeenNthCalledWith(
            1,
            7n,
            [],
            [1n],
            expect.any(Date),
        );
        expect(mocks.store.journal.apply).toHaveBeenNthCalledWith(
            2,
            7n,
            [expect.objectContaining({ value: 30 })],
            [2n],
            expect.any(Date),
        );
        expect(mocks.store.state.rows).toEqual([]);
    });

    it('одна строка не применилась — остальные применены, она осталась до следующего раза; одна тревога', async () => {
        const mocks = makeService(
            [
                { id: 1n, record: record(30, 25) },
                { id: 2n, record: record(40, 31) },
                { id: 3n, record: record(50, 40) },
            ],
            { failRow: 2n },
        );

        await expect(mocks.service.applyHeld(DOMAIN, 7n)).resolves.toBe(2);

        expect(mocks.store.state.rows.map(row => row.id)).toEqual([2n]);
        expect(mocks.store.state.norms.map(norm => norm.userId).sort()).toEqual(
            [25, 40],
        );
        const alerts = mocks.warn.mock.calls.filter(
            call => (call[1] as { telegram?: boolean })?.telegram === true,
        );
        expect(alerts).toHaveLength(1);
        expect(String(alerts[0][0])).toContain('2: deadlock');
        expect(mocks.cache.invalidate).toHaveBeenCalledWith(DOMAIN);
    });

    it('строку уже применил другой процесс (истёк замок) — дальше не идём, без тревоги: остальное применяет он', async () => {
        const mocks = makeService(
            [
                { id: 1n, record: record(30, 25) },
                { id: 2n, record: record(40, 31) },
                { id: 3n, record: record(50, 40) },
            ],
            { goneRow: 2n },
        );

        await expect(mocks.service.applyHeld(DOMAIN, 7n)).resolves.toBe(1);

        expect(mocks.store.journal.apply).toHaveBeenCalledTimes(2);
        expect(mocks.store.state.rows.map(row => row.id)).toEqual([3n]);
        expect(mocks.store.state.norms.map(norm => norm.userId)).toEqual([25]);
        const alerts = mocks.warn.mock.calls.filter(
            call => (call[1] as { telegram?: boolean })?.telegram === true,
        );
        expect(alerts).toHaveLength(0);
        expect(mocks.cache.invalidate).toHaveBeenCalledWith(DOMAIN);
    });

    it('строка ждала замок, а руководитель тем временем добавил норму — итог как при немедленном применении', async () => {
        const manager: PlanNormRecord = {
            id: 'manager',
            userId: 25,
            code: CALLS,
            unit: 'month',
            value: 30,
            validFrom: '2026-12-05',
            createdAt: Date.parse('2026-12-12T10:00:00.000Z'),
            createdBy: 9,
        };
        // Немедленно: сохранение 10.12 применено до нормы руководителя.
        const now = makeService([{ id: 1n, record: record(30) }]);
        await now.service.applyPending(DOMAIN, 7n);
        jest.restoreAllMocks();

        // С задержкой: замок был занят, норма руководителя уже в базе.
        const later = makeService([{ id: 1n, record: record(30) }], {
            lock: false,
        });
        await expect(
            later.service.applyPending(DOMAIN, 7n),
        ).resolves.toBeNull();
        later.store.state.norms.push(manager);
        later.locks.acquire.mockResolvedValue({ key: 'k', token: 't' });
        await later.service.applyPending(DOMAIN, 7n);

        const fromJournal = (norms: PlanNormRecord[]) =>
            norms
                .filter(norm => norm.id !== 'manager')
                .map(norm => ({
                    userId: norm.userId,
                    unit: norm.unit,
                    value: norm.value,
                    validFrom: norm.validFrom,
                    createdAt: norm.createdAt,
                }));
        expect(fromJournal(later.store.state.norms)).toEqual(
            fromJournal(now.store.state.norms),
        );
        expect(fromJournal(later.store.state.norms)).toEqual([
            expect.objectContaining({
                validFrom: '2026-12-01',
                value: 30,
                createdAt: Date.parse('2026-12-10T09:00:00.000Z'),
            }),
        ]);
    });

    it('следующие строки видят нормы, созданные предыдущими (дубль подряд — одна норма)', async () => {
        const mocks = makeService([
            { id: 1n, record: record(30) },
            { id: 2n, record: record(30, 25, '2026-12-11T09:00:00.000Z') },
        ]);

        await mocks.service.applyHeld(DOMAIN, 7n);

        expect(mocks.store.state.norms).toHaveLength(1);
        expect(mocks.store.state.rows).toEqual([]);
    });
});
