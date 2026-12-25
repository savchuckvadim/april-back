import type { KpiTaskFactRepository } from '@lib/kpi-task-store';
import type { KpiTaskStoreReads } from './task-store-source.types';

/** Чтение базы задач для потребителя: портал и группа обзвона подставлены. */
export const taskStoreReads = (
    facts: Pick<KpiTaskFactRepository, 'findInRanges' | 'countByResponsible'>,
    portalId: bigint,
    groupId: number,
): KpiTaskStoreReads => ({
    rows: (responsibleIds, ranges) =>
        facts.findInRanges({ portalId, groupId, responsibleIds, ranges }),
    counts: (responsibleIds, ranges) =>
        facts.countByResponsible({ portalId, groupId, responsibleIds, ranges }),
});
