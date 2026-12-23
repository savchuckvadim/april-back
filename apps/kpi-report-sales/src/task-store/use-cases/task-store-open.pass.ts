import { KPI_TASK_STORE_RELOAD_MAX_PAGES } from '../constants/task-store.const';
import { openReloadFilter } from '../lib/task-store-filters.util';
import type {
    KpiTaskStoreFacts,
    KpiTaskStorePass,
    KpiTaskStorePassContext,
    KpiTaskStorePassReport,
} from '../lib/task-store-pass.types';
import { KpiTaskStoreWriteBuffer } from '../lib/task-store-write-buffer';

/**
 * Ночная перечитка открытых (каждую ночь, кроме ночи полной): задачи
 * группы не в закрытом статусе курсором `>ID`, upsert. После успешного
 * прохода — строки, которые в базе открыты, но в проходе не встретились
 * (закрылись, удалены, ушли из группы), дочитываются по номерам без
 * фильтра группы: нашлась в группе — upsert, не нашлась или в другой
 * группе — удалить. Курсор дочитки не трогаем. Не Injectable.
 */
export class KpiTaskStoreOpenPass implements KpiTaskStorePass {
    constructor(private readonly facts: KpiTaskStoreFacts) {}

    async run(
        context: KpiTaskStorePassContext,
    ): Promise<KpiTaskStorePassReport> {
        const { portalId, groupId, reader, startedAt } = context;
        const buffer = new KpiTaskStoreWriteBuffer(
            this.facts,
            portalId,
            startedAt,
        );
        const seen = new Set<number>();
        let read = 0;
        const walk = await reader.walk(
            openReloadFilter(groupId),
            async page => {
                read += page.rows.length + page.skipped;
                const own = page.rows.filter(row => row.groupId === groupId);
                for (const row of own) seen.add(row.taskId);
                await buffer.add(own);
            },
            KPI_TASK_STORE_RELOAD_MAX_PAGES,
        );
        if (!walk.complete) {
            await buffer.flush();
            return {
                read,
                written: buffer.written,
                deleted: 0,
                marks: {},
                failure:
                    `перечитка открытых упёрлась в предохранитель ${KPI_TASK_STORE_RELOAD_MAX_PAGES} ` +
                    'страниц — пропавшие открытые не дочитаны',
            };
        }
        const missing = (await this.facts.listOpenTaskIds(portalId)).filter(
            id => !seen.has(id),
        );
        const found = await reader.readByIds(missing);
        read += found.rows.length + found.skipped;
        const stillOwn = found.rows.filter(row => row.groupId === groupId);
        await buffer.add(stillOwn);
        await buffer.flush();
        const kept = new Set(stillOwn.map(row => row.taskId));
        const deleted = await this.facts.deleteByTaskIds(
            portalId,
            missing.filter(id => !kept.has(id)),
        );
        return {
            read,
            written: buffer.written,
            deleted,
            marks: { openReloadedAt: context.now() },
        };
    }
}
