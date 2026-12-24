import {
    KPI_TASK_STORE_FULL_CURSOR_MARGIN_MS,
    KPI_TASK_STORE_RELOAD_MAX_PAGES,
} from '../constants/task-store.const';
import { fullReloadFilter } from '../lib/task-store-filters.util';
import { unparsedRowsFailure } from '../lib/task-store-pass.util';
import type {
    KpiTaskStoreFacts,
    KpiTaskStorePass,
    KpiTaskStorePassContext,
    KpiTaskStorePassReport,
} from '../lib/task-store-pass.types';
import { KpiTaskStoreWriteBuffer } from '../lib/task-store-write-buffer';

/**
 * Полная перечитка (раз в неделю ночью, первая загрузка, смена группы,
 * кнопка «полная» в админке): все задачи группы курсором `>ID`, upsert по
 * ходу, увиденные id — в памяти. Только после УСПЕШНОГО прохода удаляются
 * строки портала, которых не было (и строки чужой группы); сбой или
 * предохранитель посередине ничего не удаляют. Пустая выгрузка при
 * непустой базе и строки ответа без номера или статуса — ошибка (сбойная
 * выгрузка не стирает хранилище: неразобранная задача иначе ушла бы в
 * «пропавшие»). Курсор — момент НАЧАЛА прохода минус запас; база полная на
 * момент начала прохода (delta_at) — правки задач, которые проход уже
 * миновал, подберёт ближайшая дочитка. Не Injectable.
 */
export class KpiTaskStoreFullPass implements KpiTaskStorePass {
    constructor(private readonly facts: KpiTaskStoreFacts) {}

    async run(
        context: KpiTaskStorePassContext,
    ): Promise<KpiTaskStorePassReport> {
        const { portalId, groupId, reader, startedAt } = context;
        const stored = await this.facts.countRows(portalId);
        const buffer = new KpiTaskStoreWriteBuffer(
            this.facts,
            portalId,
            startedAt,
        );
        const seen = new Set<number>();
        let read = 0;
        const walk = await reader.walk(
            fullReloadFilter(groupId),
            async page => {
                read += page.rows.length + page.skipped;
                // Фильтр уже по группе; строка другой группы (гонка) не
                // считается увиденной — её удалит разность ниже.
                const own = page.rows.filter(row => row.groupId === groupId);
                for (const row of own) seen.add(row.taskId);
                await buffer.add(own);
            },
            KPI_TASK_STORE_RELOAD_MAX_PAGES,
        );
        await buffer.flush();
        const partial = {
            read,
            written: buffer.written,
            deleted: 0,
            marks: {},
        };
        if (!walk.complete) {
            return {
                ...partial,
                failure:
                    `полная перечитка упёрлась в предохранитель ${KPI_TASK_STORE_RELOAD_MAX_PAGES} ` +
                    'страниц — строки хранилища не удалены',
            };
        }
        if (walk.skipped > 0) {
            return {
                ...partial,
                failure: unparsedRowsFailure(
                    walk.skipped,
                    'полная перечитка не удалила ни одной строки',
                ),
            };
        }
        if (!seen.size && stored > 0) {
            return {
                ...partial,
                failure:
                    `полная перечитка не увидела ни одной задачи группы ${groupId}, ` +
                    `а в базе ${stored} строк — строки не удалены (похоже на сбойную выгрузку)`,
            };
        }
        const deleted = await this.facts.deleteExceptSeen(portalId, seen, {
            groupId,
            allowEmptySeen: stored === 0,
        });
        const end = context.now();
        return {
            ...partial,
            deleted,
            marks: {
                groupId,
                cursorChangedAt: new Date(
                    startedAt.getTime() - KPI_TASK_STORE_FULL_CURSOR_MARGIN_MS,
                ),
                fullLoadedAt: end,
                openReloadedAt: end,
                // Свежесть базы — начало прохода, не конец: ранние id
                // прочитаны в начале (потребитель с базой старше 2 мин сам
                // дочитает правки, сделанные во время прохода).
                deltaAt: startedAt,
            },
        };
    }
}
