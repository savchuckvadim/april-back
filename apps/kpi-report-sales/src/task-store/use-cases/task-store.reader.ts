import type { KpiTaskFactRow } from '@lib/kpi-task-store';
import type { ETimeZone } from '@lib/shared/lib/date';
import type { ITaskFilter } from '@/modules/bitrix/domain/tasks/task/interface/task.interface';
import { BITRIX_LIST_PAGE_SIZE } from '../../shared/lib/list-elements-batch.util';
import {
    KPI_TASK_STORE_BY_ID_CHUNK,
    KPI_TASK_STORE_SELECT,
} from '../constants/task-store.const';
import { byIdsFilter } from '../lib/task-store-filters.util';
import {
    kpiTaskFactRowOf,
    taskIdOf,
    taskRowsOfResponse,
} from '../lib/task-store-row.mapper';

/**
 * Инстанс Битрикса для чтения задач хранилища: одиночный `tasks.task.list`
 * (обёртка библиотеки, ответ целиком — с `time` для защиты по лимиту).
 */
export interface KpiTaskStoreBitrix {
    task: {
        getList(
            filter?: ITaskFilter,
            select?: string[],
            order?: { id?: 'asc' },
            start?: number,
        ): Promise<unknown>;
    };
}

/** Как читать: проверка ответа (лимит времени метода) и пауза между страницами. */
export interface KpiTaskStoreReaderOptions {
    onResponse?: (body: unknown) => Promise<void>;
    pagePauseMs?: number;
    /** Пауза (тесты подставляют мгновенную). */
    sleep?: (ms: number) => Promise<void>;
}

/** Страница прохода: разобранные строки и сколько не разобралось (без id/статуса). */
export interface KpiTaskStorePage {
    rows: KpiTaskFactRow[];
    skipped: number;
}

/** Итог обхода: страниц, строк, неразобранных и дошёл ли до конца списка. */
export interface KpiTaskStoreWalk {
    pages: number;
    rows: number;
    skipped: number;
    complete: boolean;
}

/** Без total: Битрикс не считает общее число на каждой странице. */
const NO_TOTAL_START = -1;

const defaultSleep = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms));

/**
 * Чтение задач для хранилища: страницы строго по одной (никаких
 * параллельных запросов к одному Битриксу), `start: -1` и курсор `>ID` по
 * возрастанию ID, select только номеров, дат и статуса. Каждая страница
 * отдаётся обработчику сразу — проход пишет по ходу. Предохранитель
 * страниц — параметр обхода: упёрлись — `complete: false`.
 * НЕ Injectable: инстанс Битрикса — параметр конструктора.
 */
export class KpiTaskStoreReader {
    private requestCount = 0;

    constructor(
        private readonly bitrix: KpiTaskStoreBitrix,
        private readonly timezone: ETimeZone,
        private readonly options: KpiTaskStoreReaderOptions = {},
    ) {}

    /** Сколько запросов к Битриксу ушло через этот читатель. */
    get requests(): number {
        return this.requestCount;
    }

    /** Обойти фильтр страницами по `>ID`; каждую страницу — в `onPage`. */
    async walk(
        filter: ITaskFilter,
        onPage: (page: KpiTaskStorePage) => Promise<void>,
        maxPages: number,
    ): Promise<KpiTaskStoreWalk> {
        const walk: KpiTaskStoreWalk = {
            pages: 0,
            rows: 0,
            skipped: 0,
            complete: false,
        };
        let lastId = 0;
        for (;;) {
            if (walk.pages >= maxPages) return walk;
            if (walk.pages > 0) await this.pause();
            const raw = await this.fetch({ ...filter, '>ID': lastId });
            walk.pages += 1;
            const page = this.parse(raw);
            walk.rows += page.rows.length;
            walk.skipped += page.skipped;
            await onPage(page);
            const maxId = raw.reduce(
                (max, row) => Math.max(max, taskIdOf(row)),
                lastId,
            );
            // Неполная страница — последняя. ID не вырос — курсор не
            // сработал: дальше пошёл бы круг по той же странице.
            if (raw.length < BITRIX_LIST_PAGE_SIZE || maxId <= lastId) {
                walk.complete = true;
                return walk;
            }
            lastId = maxId;
        }
    }

    /** Задачи по номерам (до 50 на запрос, без фильтра группы); нет задачи — нет строки. */
    async readByIds(ids: readonly number[]): Promise<KpiTaskStorePage> {
        const result: KpiTaskStorePage = { rows: [], skipped: 0 };
        for (let i = 0; i < ids.length; i += KPI_TASK_STORE_BY_ID_CHUNK) {
            if (i > 0) await this.pause();
            const chunk = ids.slice(i, i + KPI_TASK_STORE_BY_ID_CHUNK);
            const page = this.parse(await this.fetch(byIdsFilter(chunk)));
            result.rows.push(...page.rows);
            result.skipped += page.skipped;
        }
        return result;
    }

    private async fetch(
        filter: ITaskFilter,
    ): Promise<Record<string, unknown>[]> {
        this.requestCount += 1;
        const body = await this.bitrix.task.getList(
            filter,
            [...KPI_TASK_STORE_SELECT],
            { id: 'asc' },
            NO_TOTAL_START,
        );
        if (this.options.onResponse) await this.options.onResponse(body);
        return taskRowsOfResponse(body);
    }

    private parse(raw: readonly Record<string, unknown>[]): KpiTaskStorePage {
        const page: KpiTaskStorePage = { rows: [], skipped: 0 };
        for (const row of raw) {
            const parsed = kpiTaskFactRowOf(row, this.timezone);
            if (parsed) page.rows.push(parsed);
            else page.skipped += 1;
        }
        return page;
    }

    private async pause(): Promise<void> {
        const ms = this.options.pagePauseMs ?? 0;
        if (ms > 0) await (this.options.sleep ?? defaultSleep)(ms);
    }
}
