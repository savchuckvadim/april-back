import { BITRIX_LIST_PAGE_SIZE } from '../../shared/lib/list-elements-batch.util';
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
import { unparsedRowsFailure } from '../lib/task-store-pass.util';
import { KpiTaskStoreWriteBuffer } from '../lib/task-store-write-buffer';

/** Упёрлась в предохранитель: фон сбрасывает курсор, вход — только «не удалась». */
function overflowReport(
    context: KpiTaskStorePassContext,
    counts: Pick<KpiTaskStorePassReport, 'read' | 'written' | 'deleted'>,
    cursor: Date,
): KpiTaskStorePassReport {
    const cap = context.entryPageCap;
    if (cap !== undefined) {
        return {
            ...counts,
            marks: {},
            failure:
                `${KPI_TASK_STORE_DELTA_OVERFLOW_ERROR} на входе (${cap} страниц, изменено больше ` +
                `${cap * BITRIX_LIST_PAGE_SIZE} задач) — курсор не сдвинут, дочитает фон по расписанию`,
        };
    }
    return {
        ...counts,
        marks: {},
        cursorLost: true,
        failure:
            `${KPI_TASK_STORE_DELTA_OVERFLOW_ERROR} (${KPI_TASK_STORE_DELTA_MAX_PAGES} страниц, ` +
            `изменено больше ${counts.read} задач) — курсор (был ${cursor.toISOString()}) сброшен: ` +
            'до полной перечитки дочиток нет, считаем из Битрикса, ночью — полная перечитка',
    };
}

/**
 * Дочитка (днём по интервалу, «Пересчитать», перед снимком листа, на
 * входе отчёта и дайджеста): `>=CHANGED_DATE` от курсора минус запас, БЕЗ
 * фильтра группы, курсор `>ID`. Задача своей группы — upsert, чужой —
 * удалить строку, если была. Курсор = max(старый, max changed_at
 * прочитанного), но не дальше начала прохода. Упёрлась в предохранитель
 * страниц: по расписанию — курсор сброшен («курсор отстал»: дочиток нет до
 * полной перечитки, потребители идут прежним путём), на входе — свой малый
 * предел, «не удалась» без сброса (дочитает фон). Строки ответа без номера
 * или статуса — сбой, курсор не сдвинут (правку иначе потеряли бы). Что
 * дочитка вообще допустима (полная загрузка той же группы, курсор не
 * отстал), решает сервис прохода до замка строки. Не Injectable.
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
            context.entryPageCap ?? KPI_TASK_STORE_DELTA_MAX_PAGES,
        );
        await buffer.flush();
        const counts = { read, written: buffer.written, deleted };
        if (!walk.complete) return overflowReport(context, counts, cursor);
        if (walk.skipped > 0) {
            return {
                ...counts,
                marks: {},
                failure: unparsedRowsFailure(walk.skipped, 'курсор не сдвинут'),
            };
        }
        return {
            ...counts,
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
