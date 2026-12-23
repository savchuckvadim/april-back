import {
    KPI_TASK_STORE_DELTA_MARGIN_MS,
    KPI_TASK_STORE_DELTA_MAX_PAGES,
    KPI_TASK_STORE_DELTA_OVERFLOW_ERROR,
} from '../constants/task-store.const';
import { deltaFilter } from '../lib/task-store-filters.util';
import type {
    KpiTaskStoreFacts,
    KpiTaskStorePass,
    KpiTaskStorePassContext,
    KpiTaskStorePassReport,
} from '../lib/task-store-pass.types';
import { KpiTaskStoreWriteBuffer } from '../lib/task-store-write-buffer';

/**
 * Дочитка (днём по интервалу, «Пересчитать», перед снимком листа, на
 * входе отчёта и дайджеста): `>=CHANGED_DATE` от курсора минус запас, БЕЗ
 * фильтра группы, курсор `>ID`. Задача своей группы — upsert, чужой —
 * удалить строку, если была. Курсор = max(старый, max changed_at
 * прочитанного), но не дальше начала прохода. Упёрлась в предохранитель страниц — курсор не двигаем,
 * «ошибка» с понятной причиной (ночью — полная перечитка). Что дочитка
 * вообще допустима (есть полная загрузка той же группы), решает сервис
 * прохода до замка строки. Не Injectable.
 */
export class KpiTaskStoreDeltaPass implements KpiTaskStorePass {
    constructor(private readonly facts: KpiTaskStoreFacts) {}

    async run(
        context: KpiTaskStorePassContext,
    ): Promise<KpiTaskStorePassReport> {
        const { portalId, groupId, reader, startedAt, sync } = context;
        const cursor = sync?.cursorChangedAt ?? sync?.fullLoadedAt ?? startedAt;
        const buffer = new KpiTaskStoreWriteBuffer(
            this.facts,
            portalId,
            startedAt,
        );
        let read = 0;
        let deleted = 0;
        let maxChanged = cursor.getTime();
        const walk = await reader.walk(
            deltaFilter(
                new Date(cursor.getTime() - KPI_TASK_STORE_DELTA_MARGIN_MS),
            ),
            async page => {
                read += page.rows.length + page.skipped;
                for (const row of page.rows) {
                    const changed = row.changedAt?.getTime();
                    if (changed !== undefined && changed > maxChanged) {
                        maxChanged = changed;
                    }
                }
                await buffer.add(
                    page.rows.filter(row => row.groupId === groupId),
                );
                const foreign = page.rows
                    .filter(row => row.groupId !== groupId)
                    .map(row => row.taskId);
                if (foreign.length) {
                    deleted += await this.facts.deleteByTaskIds(
                        portalId,
                        foreign,
                    );
                }
            },
            KPI_TASK_STORE_DELTA_MAX_PAGES,
        );
        await buffer.flush();
        if (!walk.complete) {
            return {
                read,
                written: buffer.written,
                deleted,
                marks: {},
                failure:
                    `${KPI_TASK_STORE_DELTA_OVERFLOW_ERROR} (${KPI_TASK_STORE_DELTA_MAX_PAGES} ` +
                    `страниц, изменено больше ${read} задач) — курсор не сдвинут, ночью — полная перечитка`,
            };
        }
        return {
            read,
            written: buffer.written,
            deleted,
            marks: {
                // Не дальше начала прохода: часы Битрикса впереди или мусорная
                // дата в задаче не уводят курсор в будущее (иначе следующие
                // дочитки молча пропускали бы правки до полной перечитки).
                cursorChangedAt: new Date(
                    Math.min(maxChanged, startedAt.getTime()),
                ),
                deltaAt: context.now(),
            },
        };
    }
}
