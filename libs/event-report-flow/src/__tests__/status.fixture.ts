import type { AppCacheService } from '@lib/app-cache';
import { EventFlowStatusService } from '../status/event-flow-status.service';

/** Статус операции на AppCache в памяти: значение живёт по ключу. */
export const makeMemoryStatuses = (): EventFlowStatusService => {
    const store = new Map<string, unknown>();
    const appCache = {
        get: (ref: { domain: string; key: string }) =>
            Promise.resolve(store.get(`${ref.domain}:${ref.key}`) ?? null),
        set: (opts: { domain: string; key: string; data: unknown }) => {
            store.set(`${opts.domain}:${opts.key}`, opts.data);
            return Promise.resolve({});
        },
    };
    return new EventFlowStatusService(appCache as unknown as AppCacheService);
};
