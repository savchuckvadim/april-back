/**
 * Общие типы проходов хранилища задач: что получает проход, что он
 * возвращает и итог для вызывающего (воркер, короткая дочитка на входе).
 */
import type {
    KpiTaskFactRepository,
    KpiTaskStoreJobKind,
    KpiTaskSyncState,
    KpiTaskSyncWrite,
} from '@lib/kpi-task-store';
import type { KpiTaskStoreReader } from '../use-cases/task-store.reader';

/** Репозиторий строк, нужный проходам (тесты подставляют свой). */
export type KpiTaskStoreFacts = Pick<
    KpiTaskFactRepository,
    | 'upsertMany'
    | 'deleteByTaskIds'
    | 'deleteExceptSeen'
    | 'listOpenTaskIds'
    | 'countRows'
>;

/** Что получает проход: портал, группа, состояние, читатель и часы. */
export interface KpiTaskStorePassContext {
    domain: string;
    portalId: bigint;
    groupId: number;
    sync: KpiTaskSyncState | null;
    reader: KpiTaskStoreReader;
    /** Момент начала прохода (и syncedAt записанных строк). */
    startedAt: Date;
    now: () => Date;
    /**
     * Короткая дочитка на входе: свой малый предел страниц; упёрлась —
     * «не удалась», курсор не сбрасывается (дочитает фон). Не задан — фон.
     */
    entryPageCap?: number;
}

/** Отметки строки состояния, которые пишет удачный проход. */
export type KpiTaskStorePassMarks = Pick<
    KpiTaskSyncWrite,
    | 'groupId'
    | 'cursorChangedAt'
    | 'fullLoadedAt'
    | 'openReloadedAt'
    | 'deltaAt'
>;

/** Итог прохода: числа для журнала, отметки и своя причина «не дошёл». */
export interface KpiTaskStorePassReport {
    read: number;
    written: number;
    deleted: number;
    marks: KpiTaskStorePassMarks;
    /**
     * Проход не дошёл до конца по своей причине (предохранитель, пустая
     * выгрузка, неразобранные строки): статус «ошибка» с этим текстом,
     * отметки не пишутся.
     */
    failure?: string;
    /**
     * Дочитка по расписанию упёрлась в предохранитель: курсор сбросить
     * (пустой курсор при полной загрузке — «курсор отстал», до полной
     * перечитки дочиток нет, потребители идут прежним путём).
     */
    cursorLost?: true;
}

/** Проход: полная перечитка, перечитка открытых или дочитка. */
export interface KpiTaskStorePass {
    run(context: KpiTaskStorePassContext): Promise<KpiTaskStorePassReport>;
}

/** Исход прохода для вызывающего. */
export const KPI_TASK_STORE_PASS_OUTCOME = {
    done: 'done',
    /** Не нужен или нельзя (нет группы, нет полной загрузки, сменилась группа). */
    skipped: 'skipped',
    /** Замок портала занят другим проходом. */
    locked: 'locked',
    error: 'error',
} as const;
export type KpiTaskStorePassOutcome =
    (typeof KPI_TASK_STORE_PASS_OUTCOME)[keyof typeof KPI_TASK_STORE_PASS_OUTCOME];

export interface KpiTaskStorePassResult {
    domain: string;
    /** Какой проход выполнялся (ночью открытые могли стать полной). */
    kind: KpiTaskStoreJobKind;
    outcome: KpiTaskStorePassOutcome;
    /** Почему не done; у done — null. */
    reason: string | null;
    /** delta_at строки состояния после прохода (или прежний; неизвестен — null). */
    deltaAt: Date | null;
}
