import { Logger } from '@nestjs/common';
import type { KpiTaskFactQuery, KpiTaskFactRow } from '@lib/kpi-task-store';
import type { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import { buildDigestTaskHistoryKey } from '../../digest/cache/digest-cache-key.util';
import type { KpiTaskStoreAfterPass } from '../services/task-store-pass.service';
import { KpiTaskHistoryWarmUpService } from '../services/task-history-warm-up.service';
import { DOMAIN, factRow, GROUP } from './task-store.fixture';

/** 10:00 МСК 23.12; начало местного дня — 22.12 21:00 UTC. */
const NOW = new Date('2026-12-23T07:00:00Z');
const D0 = new Date('2026-12-22T21:00:00Z');

/** Изменена сегодня в 09:00 МСК, создана давно — история нужна. */
const changedToday = (taskId: number, patch: Partial<KpiTaskFactRow> = {}) =>
    factRow(taskId, {
        changedAt: new Date('2026-12-23T06:00:00Z'),
        deadlineAt: new Date('2026-12-23T15:00:00Z'),
        ...patch,
    });

const createBitrix = () => {
    const pending: string[] = [];
    const historyList = jest.fn((key: string) => {
        pending.push(key);
    });
    const callBatchWithConcurrency = jest.fn(() => {
        const result: Record<string, unknown> = {};
        for (const key of pending.splice(0)) result[key] = { list: [] };
        return Promise.resolve([
            { result, result_error: {}, result_total: {}, result_next: {} },
        ] as unknown as IBitrixBatchResponseResult[]);
    });
    return {
        bitrix: {
            batch: { task: { historyList } },
            api: { callBatchWithConcurrency },
        },
        historyList,
        callBatchWithConcurrency,
    };
};

const setup = (options: {
    enabled?: boolean;
    rows?: KpiTaskFactRow[];
    cached?: number[];
}) => {
    const appSettings = {
        resolve: jest.fn(() =>
            Promise.resolve({ digestTasksEnabled: options.enabled !== false }),
        ),
    };
    const facts = {
        findInRanges: jest.fn<Promise<KpiTaskFactRow[]>, [KpiTaskFactQuery]>(
            () => Promise.resolve(options.rows ?? []),
        ),
    };
    const cache = {
        getMany: jest.fn((_domain: string, keys: readonly string[]) =>
            Promise.resolve(
                keys.map(key =>
                    (options.cached ?? []).some(id =>
                        key.includes(`:task-hist:${id}:`),
                    )
                        ? []
                        : null,
                ),
            ),
        ),
        setMany: jest.fn(() => Promise.resolve()),
    };
    const service = new KpiTaskHistoryWarmUpService(
        appSettings as never,
        facts as never,
        cache as never,
    );
    return { service, facts, cache };
};

const afterOf = (bitrix: unknown): KpiTaskStoreAfterPass => ({
    domain: DOMAIN,
    portalId: 1n,
    groupId: GROUP,
    bitrix: bitrix as never,
    now: NOW,
});

describe('KpiTaskHistoryWarmUpService (прогрев истории задач для дайджеста)', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('задачи дайджеста выключены — ни базы, ни Битрикса', async () => {
        const { service, facts } = setup({ enabled: false });
        const { bitrix, historyList } = createBitrix();
        expect(await service.warm(afterOf(bitrix))).toBeNull();
        expect(facts.findInRanges).not.toHaveBeenCalled();
        expect(historyList).not.toHaveBeenCalled();
    });

    it('выборка из базы: группа портала, изменены с начала местного дня, срок не раньше начала дня', async () => {
        const { service, facts } = setup({});
        await service.warm(afterOf(createBitrix().bitrix));
        expect(facts.findInRanges).toHaveBeenCalledWith({
            portalId: 1n,
            groupId: GROUP,
            ranges: [{ changedFrom: D0, deadlineFrom: D0 }],
        });
    });

    it('история — только нужным (без «созданных сегодня без правок»), из кэша не перечитывается; ключ кэша — id + момент изменения', async () => {
        const createdUntouched = changedToday(3, {
            createdAt: new Date('2026-12-23T06:00:00Z'),
            changedAt: new Date('2026-12-23T06:00:30Z'),
        });
        const { service, cache } = setup({
            rows: [changedToday(1), changedToday(2), createdUntouched],
            cached: [2],
        });
        const { bitrix, historyList, callBatchWithConcurrency } =
            createBitrix();
        const result = await service.warm(afterOf(bitrix));
        expect(result).toEqual({ targets: 2, cached: 1, calls: 1, missing: 0 });
        expect(historyList).toHaveBeenCalledTimes(1);
        expect(historyList).toHaveBeenCalledWith('hist_1_0', { taskId: 1 });
        expect(callBatchWithConcurrency).toHaveBeenCalledWith(1, {
            strict: true,
        });
        expect(cache.setMany).toHaveBeenCalledWith(DOMAIN, [
            expect.objectContaining({
                key: buildDigestTaskHistoryKey(
                    1,
                    new Date('2026-12-23T06:00:00Z').getTime(),
                ),
            }),
        ]);
    });

    it('нечего греть — без Битрикса', async () => {
        const { service } = setup({ rows: [] });
        const { bitrix, callBatchWithConcurrency } = createBitrix();
        expect(await service.warm(afterOf(bitrix))).toEqual({
            targets: 0,
            cached: 0,
            calls: 0,
            missing: 0,
        });
        expect(callBatchWithConcurrency).not.toHaveBeenCalled();
    });
});
