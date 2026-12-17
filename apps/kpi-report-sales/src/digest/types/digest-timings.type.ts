/**
 * Замер этапов генерации дайджеста — одна строка журнала на генерацию
 * (`formatDigestTimings`): сколько заняли записи, звонки, задачи,
 * просрочки и презентации и откуда взяты данные.
 */
import type { KpiDigestSource } from '../constants/digest.const';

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
}

/** Задачи дня: мс и счётчики. */
export interface DigestTasksTiming extends DigestTasksStats {
    ms: number;
}

/** Этапы секции задач: «просрочено сейчас» и задачи дня. */
export interface DigestTasksSectionTimings {
    overdueMs: number;
    tasks: DigestTasksTiming;
}

/** Этапы партиций дня: записи (оба прохода), звонки, презентации. */
export interface DigestPartitionsTimings {
    records: DigestStageTiming;
    calls: DigestStageTiming;
    presentationsMs: number;
}

/** Все этапы генерации. */
export interface DigestTimings
    extends DigestPartitionsTimings,
        DigestTasksSectionTimings {
    totalMs: number;
}
