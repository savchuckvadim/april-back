/**
 * Порт хранилища задач для потребителей (отчёт, дайджест, лист Google):
 * потребитель не знает ни репозиториев, ни Prisma — только «посчитай из
 * Битрикса так-то, из базы так-то, сверь так-то», а источник решает, что
 * отдать (режим портала, готовность и свежесть базы).
 */
import type { KpiTaskFactRange, KpiTaskFactRow } from '@lib/kpi-task-store';
import type {
    KpiTaskStoreConsumer,
    KpiTaskStoreRefresh,
    KpiTaskStoreValueSource,
} from './task-store-source.const';

/** Чей счёт: портал, текущая группа обзвона, нужна ли дочитка, момент. */
export interface KpiTaskStoreTarget {
    domain: string;
    /** Группа обзвона портала сейчас (база другой группы не годится). */
    groupId: number;
    refresh: KpiTaskStoreRefresh;
    now?: Date;
}

/** Чтение базы задач портала (портал и группа уже подставлены). */
export interface KpiTaskStoreReads {
    /** Строки выбранных ответственных, попавшие хоть в одну выборку (ИЛИ). */
    rows(
        responsibleIds: readonly number[],
        ranges: readonly KpiTaskFactRange[],
    ): Promise<KpiTaskFactRow[]>;
    /** Число задач выборки по ответственным (нет задач — нет в карте). */
    counts(
        responsibleIds: readonly number[],
        ranges: readonly KpiTaskFactRange[],
    ): Promise<Map<number, number>>;
}

/** Итог сверки «Битрикс против базы» одного счёта (режим shadow). */
export interface KpiTaskStoreCheck {
    matched: number;
    mismatched: number;
    /** Не сравнивали: у Битрикса выборка упёрлась в предохранитель. */
    skipped: number;
    /** Первое расхождение; совпало всё — null. */
    sample: KpiTaskStoreCheckSample | null;
}

/**
 * Сверки нет: число Битрикса не живое (кэш закрытых месяцев) — сравнение
 * с базой на сейчас показало бы расхождения кэша, а не базы.
 */
export interface KpiTaskStoreNoCheck {
    unchecked: string;
}

export interface KpiTaskStoreCheckSample {
    userId: string;
    bitrix: number;
    store: number;
    /** Задачи, которые есть только с одной стороны (сверка по составу). */
    differentIds?: readonly number[];
}

/** Как посчитать одно и то же двумя путями. */
export interface KpiTaskStoreCompute<T> {
    /** Подпись периода в строке сверки (`2026-12-01…2026-12-31`, «сейчас»). */
    period: string;
    /**
     * Прежний путь целиком (со своими кэшами): режим off, база не готова или
     * не прочиталась, число людям в shadow. Из базы — только `store`.
     */
    bitrix: () => Promise<T>;
    store: (reads: KpiTaskStoreReads) => Promise<T>;
    /**
     * Сверка в режиме shadow; не задана — без строки сверки. Число Битрикса
     * не живое — `{ unchecked: причина }`, строка «сверки нет».
     */
    check?: (bitrix: T, store: T) => KpiTaskStoreCheck | KpiTaskStoreNoCheck;
}

/** Отданное значение и откуда оно. */
export interface KpiTaskStoreSourced<T> {
    value: T;
    source: KpiTaskStoreValueSource;
}

/** Число базы до дочитки на входе и момент, на который база была свежей. */
export interface KpiTaskStoreBeforeRefresh<T> {
    value: T;
    asOf: Date;
}

/** Счёт одного потребителя (один на расчёт: решение о базе — одно). */
export interface KpiTaskStoreRunPort {
    compute<T>(
        consumer: KpiTaskStoreConsumer,
        spec: KpiTaskStoreCompute<T>,
    ): Promise<KpiTaskStoreSourced<T>>;
    /**
     * Счёт возьмёт число из базы, без Битрикса: режим `on` и база готова —
     * то же решение, что у `compute` (одно на счёт). Не бросает.
     */
    servesFromStore(): Promise<boolean>;
    /**
     * Число базы как есть, НЕ дожидаясь дочитки на входе, — для первых цифр
     * (решение владельца 25.12: показать сразу, свежее придёт следом).
     * Итогом его отдавать нельзя — итог считает `compute`. null — показывать
     * нечего: режим не `on`, база не готова или не прочиталась, либо она и
     * так свежая (дочитки не будет, `compute` ответит сразу). Не бросает.
     */
    beforeRefresh<T>(
        store: KpiTaskStoreCompute<T>['store'],
    ): Promise<KpiTaskStoreBeforeRefresh<T> | null>;
}

/** Источник для потребителей: начать счёт портала. */
export interface KpiTaskStoreSourcePort {
    begin(target: KpiTaskStoreTarget): KpiTaskStoreRunPort;
}
