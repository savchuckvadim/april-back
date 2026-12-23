/**
 * Задачи Битрикса в дневном дайджесте: кандидаты дня, события истории,
 * классификация и партиция сотрудника в кэше. Моменты — мс эпохи, в
 * строках партиции — ISO (уходят в ответ как есть).
 */
import type { IsoDate } from '../../shared/lib/month-segments.util';
import type {
    KpiDigestTaskClosedKind,
    KpiDigestTaskEverKind,
    KpiDigestTaskNowKind,
} from '../constants/digest-tasks.const';

/** Задача-кандидат дня из `tasks.task.list` (текущее состояние). */
export interface DigestTaskCandidate {
    id: number;
    responsibleId: number;
    title: string;
    createdAt: number | null;
    changedAt: number | null;
    deadlineAt: number | null;
    /** Закрыта без даты закрытия — момент последнего изменения. */
    closedAt: number | null;
    /** «Ждёт контроля» или «завершена». */
    closed: boolean;
    /** Сырые привязки UF_CRM_TASK: D_, CO_, L_, C_. */
    crm: string[];
}

/** Поле события истории, которое нужно линии срока и статуса. */
export const DIGEST_TASK_HISTORY_FIELDS = ['DEADLINE', 'STATUS'] as const;
export type DigestTaskHistoryField =
    (typeof DIGEST_TASK_HISTORY_FIELDS)[number];

/** Событие истории задачи: только срок и статус (остальное не храним). */
export interface DigestTaskHistoryEvent {
    /** id события Битрикса — порядок при равном времени; нет — null. */
    id: number | null;
    at: number;
    field: DigestTaskHistoryField;
    from: string | null;
    to: string | null;
}

/** Отрезок линии задачи: [from, to) — срок и открыта ли. */
export interface DigestTaskSegment {
    from: number;
    to: number;
    deadline: number | null;
    open: boolean;
}

/** Границы дня D в часовом поясе портала (мс). */
export interface DigestTasksBounds {
    date: IsoDate;
    /** 00:00 дня. */
    d0: number;
    /** Начало рабочего дня по графику портала. */
    t0: number;
    /** 00:00 следующего дня. */
    d1: number;
    /** Момент подсчёта. */
    now: number;
}

/** Классификация задачи для дня: колонки, разбивки, срок в T0. */
export interface DigestTaskClass {
    morning: boolean;
    /** «С утра», созданная в [D0, T0) — поставлена ночью. */
    morningNight: boolean;
    ever: boolean;
    everKind: KpiDigestTaskEverKind | null;
    /** Была в дне, но текущий срок вне дня. */
    movedAway: boolean;
    now: boolean;
    nowKind: KpiDigestTaskNowKind | null;
    closed: boolean;
    closedKind: KpiDigestTaskClosedKind | null;
    /** Срок в T0, если задача уже была и была открыта; иначе null. */
    deadlineAtStart: number | null;
}

/** Строка списка за числом (в партиции и в ответе). */
export interface DigestTaskRow {
    id: number;
    title: string;
    responsibleId: number;
    createdAt: string | null;
    deadlineNow: string | null;
    deadlineAtStart: string | null;
    closedAt: string | null;
    closed: boolean;
    morning: boolean;
    morningNight: boolean;
    ever: boolean;
    everKind: KpiDigestTaskEverKind | null;
    movedAway: boolean;
    now: boolean;
    nowKind: KpiDigestTaskNowKind | null;
    closedInDay: boolean;
    closedKind: KpiDigestTaskClosedKind | null;
    crm: string[];
}

/** Партиция задач дня одного сотрудника (кэш на сотрудника и день). */
export interface DigestTasksUserPartition {
    date: IsoDate;
    userId: number;
    /** Начало рабочего дня (T0), ISO. */
    dayStart: string;
    /**
     * «С утра» определено: подсчёт сделан не раньше T0. Сегодня до начала
     * рабочего дня — false, колонка «С утра» — null.
     */
    morningKnown: boolean;
    /** Только задачи, попавшие хотя бы в одну колонку. */
    rows: DigestTaskRow[];
    /** Задач без прочитанной истории (предохранитель вызовов). */
    historyMissing: number;
    /** Выгрузка задач упёрлась в предохранитель страниц. */
    pagesTruncated: boolean;
    /** Обрезано хоть что-то — «С утра» и «Хоть раз» занижены. */
    truncated: boolean;
    computedAt: string;
    /**
     * Собрана из хранилища задач: названий и привязок CRM в строках нет
     * (тексты клиента в базе не храним) — список за числом дочитывает их
     * для своей страницы. Нет поля — строки из Битрикса, с текстами.
     */
    textless?: boolean;
}

/** Задачи дня по запрошенным сотрудникам (userId → партиция). */
export interface DigestTasksDay {
    byUser: Record<string, DigestTasksUserPartition>;
    /** Начало рабочего дня (T0), ISO. */
    dayStart: string;
    /** Самый ранний подсчёт среди партиций, ISO. */
    computedAt: string;
    truncated: boolean;
}
