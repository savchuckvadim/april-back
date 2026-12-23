/**
 * Замер этапов генерации дайджеста — одна строка журнала на генерацию
 * (`formatDigestTimings`): сколько заняли записи, звонки, задачи,
 * просрочки и презентации и откуда взяты данные.
 */
import type { KpiDigestSource } from '../constants/digest.const';
import type { DigestPresentationsStats } from './digest-presentations.type';

/** Партиция и откуда она взята (кэш, хранилище, Битрикс). */
export interface DigestSourced<T> {
    value: T;
    source: KpiDigestSource;
}

/** Этап с источником данных: мс и откуда взято. */
export interface DigestStageTiming {
    ms: number;
    source: KpiDigestSource;
}

/**
 * Счётчики задач дня за генерацию (накапливает `DigestTasksLoader`):
 * задач прочитано из Битрикса и вызовов истории ушло в Битрикс
 * (страницы-продолжения — тоже). Партиции из кэша не считаются.
 */
export interface DigestTasksStats {
    tasks: number;
    history: number;
    /**
     * Откуда собраны партиции: база задач, Битрикс (или оба, если сборок
     * было несколько); ничего не собиралось — нет.
     */
    source?: string;
}

/** Задачи дня: мс и счётчики. */
export interface DigestTasksTiming extends DigestTasksStats {
    ms: number;
}

/** Этапы секции задач: «просрочено сейчас» и задачи дня. */
export interface DigestTasksSectionTimings {
    overdueMs: number;
    /** Откуда «просрочено сейчас»: база, Битрикс, кэш; не считалось — нет. */
    overdueSource?: string;
    tasks: DigestTasksTiming;
}

/** Этапы партиций дня: записи (оба прохода), звонки, презентации. */
export interface DigestPartitionsTimings {
    records: DigestStageTiming;
    calls: DigestStageTiming;
    presentationsMs: number;
    /**
     * Сборка презентаций: обращений к Битриксу и справочников из кэша;
     * партиция из кэша (или не собиралась) — нет.
     */
    presentationsStats?: DigestPresentationsStats | null;
    /** По требованию не считались (готовых в кэше не было); нет — считались. */
    presentationsDeferred?: boolean;
}

/**
 * Готовая копия: частей ответа всего (общие части дня и партиции задач
 * сотрудников), из них взято из кэша без сборки и возраст самой старой из
 * них (мс; из кэша ничего — null).
 */
export interface DigestCopyInfo {
    parts: number;
    fromCache: number;
    oldestAgeMs: number | null;
}

/** Все этапы генерации. */
export interface DigestTimings
    extends DigestPartitionsTimings,
        DigestTasksSectionTimings {
    totalMs: number;
    /** Нет — строка без пометки о копии (старые вызовы, тесты). */
    copy?: DigestCopyInfo;
    /**
     * Дайджест по частям: когда ушли промежуточные ответы (мс от начала
     * генерации). Пусто или нет — строка без пометки.
     */
    partialsMs?: readonly number[];
}

/**
 * Запуск генерации (в строке замера и в строке начала задачи): выборка,
 * её короткий хэш и причина — по ним видно, что два одновременных расчёта
 * были разными запросами, а не дублем. Причину точнее «обычный /
 * «Пересчитать» / повтор после сбоя» без правки фронта не узнать: первое
 * открытие, поллинг и автообновление шлют одинаковый запрос.
 */
export interface DigestRunInfo {
    /** Сотрудников в запрошенной выборке (без дублей). */
    users: number;
    /** Короткий хэш итогового набора сотрудников (usersKey). */
    usersHash: string;
    /** «Пересчитать» (forceRefresh). */
    force: boolean;
    /** Попытка задачи очереди: 1 — первая, больше — повтор после сбоя. */
    attempt: number;
    /** Сотрудников в задачах и «просрочено» (выборка + ответственные дня). */
    tasksUsers?: number;
}
