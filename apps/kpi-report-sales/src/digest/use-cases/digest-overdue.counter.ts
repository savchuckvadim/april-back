import { KpiTasksCounter, type KpiTasksBitrix } from '../../report';
import {
    compareTaskStoreCounts,
    KPI_TASK_STORE_CONSUMER,
    KPI_TASK_STORE_VALUE_SOURCE,
    type KpiTaskStoreRunPort,
    type KpiTaskStoreSourced,
} from '../../task-store/source';
import { KPI_DIGEST_OVERDUE_BATCH_CONTEXT } from '../constants/digest.const';

/** Чьи просрочки: портал и группа обзвона. */
export interface DigestOverdueCountTarget {
    domain: string;
    taskGroupId: number;
}

/**
 * «Просрочено сейчас» по сотрудникам: открытые (не «ждёт контроля» и не
 * «завершена») задачи группы обзвона со сроком раньше «сейчас». Из базы
 * задач (режим портала `on`) — группировкой строк по ответственному, тот же
 * смысл, что у фильтра счётчика; иначе — total одной команды на сотрудника
 * (`KpiTasksCounter`), в `shadow` — оба со сверкой. НЕ Injectable: инстанс
 * Битрикса — параметр.
 */
export class DigestOverdueCounter {
    constructor(
        private readonly bitrix: KpiTasksBitrix,
        private readonly taskStore?: KpiTaskStoreRunPort,
    ) {}

    /** userId → число (есть у каждого, у кого считал Битрикс; у базы — только ненулевые). */
    async count(
        target: DigestOverdueCountTarget,
        userIds: readonly number[],
        now: Date,
    ): Promise<KpiTaskStoreSourced<Map<string, number>>> {
        const fromBitrix = () => this.fromBitrix(target, userIds, now);
        if (!this.taskStore) {
            return {
                value: await fromBitrix(),
                source: KPI_TASK_STORE_VALUE_SOURCE.bitrix,
            };
        }
        return this.taskStore.compute(KPI_TASK_STORE_CONSUMER.digestOverdue, {
            period: now.toISOString(),
            bitrix: fromBitrix,
            store: async reads =>
                new Map(
                    [
                        ...(await reads.counts(userIds, [
                            { openOnly: true, deadlineTo: now },
                        ])),
                    ].map(([userId, count]) => [String(userId), count]),
                ),
            check: (bitrix, store) =>
                compareTaskStoreCounts(bitrix, store, { userIds }),
        });
    }

    private fromBitrix(
        target: DigestOverdueCountTarget,
        userIds: readonly number[],
        now: Date,
    ): Promise<Map<string, number>> {
        return new KpiTasksCounter(this.bitrix).count(
            {
                domain: target.domain,
                departament: userIds.map(id => ({
                    ID: String(id),
                    NAME: '',
                    LAST_NAME: '',
                })),
                groupId: target.taskGroupId,
                deadlineTo: now.toISOString(),
                openOnly: true,
            },
            KPI_DIGEST_OVERDUE_BATCH_CONTEXT,
        );
    }
}
