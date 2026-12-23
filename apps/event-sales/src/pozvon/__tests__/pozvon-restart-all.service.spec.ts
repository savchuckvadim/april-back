import { Logger } from '@nestjs/common';
import { Queue } from 'bull';
import { RedisService } from '@lib/core/redis/redis.service';
import { PBXService } from '@/modules/pbx';
import { POZVON_JOBS, POZVON_RESTART_ALL_CHUNK } from '../pozvon.const';
import {
    PozvonRestartAllChunkJob,
    PozvonRestartAllPlanJob,
    PozvonRestartAllService,
} from '../services/pozvon-restart-all.service';
import { PozvonSettingsReader } from '../services/pozvon-settings.reader';

/**
 * «Перезапустить всех»: второй запуск отклоняется, пачка режется на части,
 * последняя часть снимает защиту, упавший сбор — тоже.
 */

const fakeRedis = () => {
    const store = new Map<string, string>();
    const client = {
        set: jest.fn((key: string, value: string, ...args: unknown[]) => {
            if (args.includes('NX') && store.has(key))
                return Promise.resolve(null);
            store.set(key, value);
            return Promise.resolve('OK');
        }),
        get: jest.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
        del: jest.fn((key: string) =>
            Promise.resolve(store.delete(key) ? 1 : 0),
        ),
        incr: jest.fn((key: string) => {
            const next = Number(store.get(key) ?? 0) + 1;
            store.set(key, String(next));
            return Promise.resolve(next);
        }),
    };
    return {
        redis: { getClient: () => client } as unknown as RedisService,
        store,
    };
};

const make = (companies: number, allFails = false) => {
    const { redis, store } = fakeRedis();
    const add = jest.fn(() => Promise.resolve({}));
    const addBulk = jest.fn(() => Promise.resolve([]));
    const rows = Array.from({ length: companies }, (_, i) => ({
        ID: i + 1,
        COMPANY_ID: String(1000 + i),
    }));
    const pbx = {
        init: jest.fn(() =>
            Promise.resolve({
                bitrix: {
                    deal: {
                        all: jest.fn((filter: Record<string, unknown>) =>
                            allFails
                                ? Promise.reject(new Error('Bitrix 500'))
                                : Promise.resolve(
                                      filter.STAGE_ID === 'C97:UC_YJOC8K'
                                          ? rows
                                          : [],
                                  ),
                        ),
                    },
                },
                PortalModel: {
                    getDealCategoryByCode: () => ({ bitrixId: '97' }),
                },
            }),
        ),
    } as unknown as PBXService;
    const settings = {
        options: jest.fn(() =>
            Promise.resolve({
                stage: { categoryId: '97', stageId: 'C97:UC_YJOC8K' },
                restartStage: { categoryId: '97', stageId: 'C97:UC_8144OL' },
                skipStages: new Set(),
            }),
        ),
    } as unknown as PozvonSettingsReader;
    const queue = { add, addBulk } as unknown as Queue<
        PozvonRestartAllPlanJob | PozvonRestartAllChunkJob
    >;
    const service = new PozvonRestartAllService(redis, pbx, settings, queue);
    return { service, add, addBulk, store };
};

describe('PozvonRestartAllService', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('второй запуск, пока первый идёт, отклоняется', async () => {
        const { service, add } = make(1);
        expect((await service.accept('gsr.bitrix24.ru')).accepted).toBe(true);
        const second = await service.accept('gsr.bitrix24.ru');
        expect(second.accepted).toBe(false);
        expect(second.message).toContain('уже идёт');
        expect(add).toHaveBeenCalledTimes(1);
        expect(add).toHaveBeenCalledWith(
            POZVON_JOBS.restartAllPlan,
            expect.anything(),
            expect.anything(),
        );
    });

    it('пачка режется на части по 50 компаний', async () => {
        const { service, addBulk } = make(POZVON_RESTART_ALL_CHUNK * 2 + 1);
        const { runId } = await service.accept('gsr.bitrix24.ru');
        await service.plan({ domain: 'gsr.bitrix24.ru', runId: String(runId) });
        const jobs = (
            addBulk.mock.calls[0] as unknown as [
                Array<{ name: string; data: PozvonRestartAllChunkJob }>,
            ]
        )[0];
        expect(jobs.map(j => j.data.targets.length)).toEqual([50, 50, 1]);
        expect(
            jobs.every(
                j =>
                    j.name === POZVON_JOBS.restartAllChunk &&
                    j.data.total === 3,
            ),
        ).toBe(true);
    });

    it('последняя часть снимает защиту — можно запускать снова', async () => {
        const { service, addBulk } = make(POZVON_RESTART_ALL_CHUNK + 1);
        const { runId } = await service.accept('gsr.bitrix24.ru');
        await service.plan({ domain: 'gsr.bitrix24.ru', runId: String(runId) });
        const jobs = (
            addBulk.mock.calls[0] as unknown as [
                Array<{ data: PozvonRestartAllChunkJob }>,
            ]
        )[0];
        await service.chunkDone(jobs[0].data);
        expect((await service.accept('gsr.bitrix24.ru')).accepted).toBe(false);
        await service.chunkDone(jobs[1].data);
        expect((await service.accept('gsr.bitrix24.ru')).accepted).toBe(true);
    });

    it('сбор упал — защита снята, а не висит 6 часов', async () => {
        const { service } = make(1, true);
        const { runId } = await service.accept('gsr.bitrix24.ru');
        await expect(
            service.plan({ domain: 'gsr.bitrix24.ru', runId: String(runId) }),
        ).rejects.toThrow();
        expect((await service.accept('gsr.bitrix24.ru')).accepted).toBe(true);
    });
});
