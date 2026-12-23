import {
    KPI_TASK_FACT_WRITE_CHUNK,
    type KpiTaskFactRow,
} from '@lib/kpi-task-store';
import type { KpiTaskStoreFacts } from './task-store-pass.types';

/**
 * Запись по ходу прохода: строки копятся до пачки записи (1000) и пишутся
 * upsert'ом по разнице; `flush` — остаток в конце. Сбой посередине
 * оставляет записанное — удаления здесь нет. Не Injectable.
 */
export class KpiTaskStoreWriteBuffer {
    private rows: KpiTaskFactRow[] = [];
    private writtenCount = 0;

    constructor(
        private readonly facts: Pick<KpiTaskStoreFacts, 'upsertMany'>,
        private readonly portalId: bigint,
        private readonly syncedAt: Date,
        private readonly size: number = KPI_TASK_FACT_WRITE_CHUNK,
    ) {}

    /** Вставлено и обновлено (неизменённые не считаются). */
    get written(): number {
        return this.writtenCount;
    }

    async add(rows: readonly KpiTaskFactRow[]): Promise<void> {
        this.rows.push(...rows);
        if (this.rows.length >= this.size) await this.flush();
    }

    async flush(): Promise<void> {
        if (!this.rows.length) return;
        const rows = this.rows;
        this.rows = [];
        const result = await this.facts.upsertMany(
            this.portalId,
            rows,
            this.syncedAt,
        );
        this.writtenCount += result.inserted + result.updated;
    }
}
