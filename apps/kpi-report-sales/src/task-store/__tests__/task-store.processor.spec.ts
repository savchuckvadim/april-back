import { Logger } from '@nestjs/common';
import type { Job } from 'bull';
import type { KpiTaskStoreJob } from '@lib/kpi-task-store';
import { KpiTaskStoreQueueProcessor } from '../queue/task-store.processor';
import { DOMAIN } from './task-store.fixture';

const JOB = {
    data: {
        kind: 'delta',
        domain: DOMAIN,
        trigger: 'schedule',
        slot: '2026-12-23T06:15',
    },
} as Job<KpiTaskStoreJob>;

describe('KpiTaskStoreQueueProcessor (воркер очереди kpi-task-store)', () => {
    afterEach(() => jest.restoreAllMocks());

    it('джоба — в исполнитель как есть', async () => {
        const runner = {
            run: jest.fn(() => Promise.resolve({ status: 'off' })),
        };
        await new KpiTaskStoreQueueProcessor(runner as never).handle(JOB);
        expect(runner.run).toHaveBeenCalledWith(JOB.data);
    });

    it('сбой вне прохода (Redis полосы, настройки) — предупреждение, джоба не падает', async () => {
        const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
        const runner = {
            run: jest.fn(() => Promise.reject(new Error('Redis недоступен'))),
        };
        await expect(
            new KpiTaskStoreQueueProcessor(runner as never).handle(JOB),
        ).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalledWith(
            `[task-store] ${DOMAIN} delta (schedule): джоба не выполнена — Redis недоступен`,
        );
    });
});
