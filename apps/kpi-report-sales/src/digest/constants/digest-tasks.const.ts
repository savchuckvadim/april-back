/**
 * Константы задач Битрикса в дневном дайджесте (колонки рядом с «План
 * CRM», задание ai/tasks/2026-12-12-digest-tasks-columns.md). Коды колонок и
 * разбивок — runtime-массивы as const: переиспользуются в @IsIn, Swagger
 * enum и в подсчёте (одна таблица «разбивка → правило»).
 */
import { DEFAULT_WORKING_HOURS } from '@lib/portal-working-hours';
import { REPORT_TASK_SELECT } from '../../report';

/**
 * Колонки задач дня:
 *  - morning — «С утра»: стояла на день в начале рабочего дня (T0);
 *  - ever — «Хоть раз за день»: была открыта со сроком в дне хоть в один момент дня;
 *  - now — «Сейчас на день»: текущий срок в дне;
 *  - closed — «Закрыто за день»: закрыта в этот день.
 */
export const KPI_DIGEST_TASK_METRICS = [
    'morning',
    'ever',
    'now',
    'closed',
] as const;
export type KpiDigestTaskMetric = (typeof KPI_DIGEST_TASK_METRICS)[number];

/**
 * Как задача из «Хоть раз за день» попала в день (части не пересекаются,
 * в сумме — ever):
 *  - morning — стояла на день уже в T0;
 *  - addedCreated — создана после T0 и стояла на день;
 *  - addedMovedIn — существовала до T0, в день попала после T0 (срок
 *    перенесён в день или задачу переоткрыли);
 *  - beforeStart — стояла на день только до T0 (закрыта или перенесена до
 *    начала рабочего дня; у сегодняшнего дня до T0 — все задачи дня).
 */
export const KPI_DIGEST_TASK_EVER_KINDS = [
    'morning',
    'addedCreated',
    'addedMovedIn',
    'beforeStart',
] as const;
export type KpiDigestTaskEverKind = (typeof KPI_DIGEST_TASK_EVER_KINDS)[number];

/** «Сейчас на день»: закрыта в этот день / закрыта позже / открыта. */
export const KPI_DIGEST_TASK_NOW_KINDS = [
    'closedInDay',
    'closedLater',
    'open',
] as const;
export type KpiDigestTaskNowKind = (typeof KPI_DIGEST_TASK_NOW_KINDS)[number];

/**
 * «Закрыто за день» по сроку: срок в этом дне / старый просроченный (до
 * дня) / на будущее (после дня) / без срока.
 */
export const KPI_DIGEST_TASK_CLOSED_KINDS = [
    'inDay',
    'overdue',
    'future',
    'noDeadline',
] as const;
export type KpiDigestTaskClosedKind =
    (typeof KPI_DIGEST_TASK_CLOSED_KINDS)[number];

/**
 * Разбивки для списка за числом: `<колонка>:<часть>`. Кроме частей ever,
 * now и closed — `morning:night` (поставлены ночью, до начала рабочего дня,
 * — создана в [D0, T0)) и `ever:movedAway` («уехали»: стояли на день, но
 * текущий срок вне дня; пересекается с частями ever).
 */
export const KPI_DIGEST_TASK_PARTS = [
    'morning:night',
    'ever:morning',
    'ever:addedCreated',
    'ever:addedMovedIn',
    'ever:beforeStart',
    'ever:movedAway',
    'now:closedInDay',
    'now:closedLater',
    'now:open',
    'closed:inDay',
    'closed:overdue',
    'closed:future',
    'closed:noDeadline',
] as const;
export type KpiDigestTaskPart = (typeof KPI_DIGEST_TASK_PARTS)[number];

/**
 * Начало рабочего дня, если график портала не прочитан: час графика по
 * умолчанию (9:00) — тот же, что у кронов event-sales.
 */
export const KPI_DIGEST_TASKS_DEFAULT_DAY_START_HOUR =
    DEFAULT_WORKING_HOURS.startHour;

/**
 * Предохранитель: вызовов `tasks.task.history.list` за один подсчёт.
 * 3000 = 60 батчей по 50: день отдела в ~20 менеджеров на первом подсчёте —
 * сотни задач (garantservisvoronezh 11.12: 498 со сроком в дне + 962
 * закрытых); дальше история берётся из кэша. Превышение — партиция
 * truncated и предупреждение, без тихой обрезки.
 */
export const KPI_DIGEST_TASK_HISTORY_CALLS_CAP = 3_000;

/** Команд в одном HTTP-батче Битрикса. */
export const KPI_DIGEST_TASK_HISTORY_BATCH_SIZE = 50;

/** Задача «создана в дне и не менялась»: изменена не позже минуты после создания. */
export const KPI_DIGEST_TASK_UNCHANGED_MS = 60_000;

/** Кэш истории задачи (ключ — id + момент изменения): 30 суток. */
export const KPI_DIGEST_TASK_HISTORY_TTL_SECONDS = 30 * 24 * 60 * 60;

/** TTL партиции задач сегодняшнего дня (и обрезанной): 5 минут. */
export const KPI_DIGEST_TASKS_OPEN_DAY_TTL_SECONDS = 300;

/**
 * Поля `tasks.task.list` дайджеста: отчётные (срок, закрытие, статус) +
 * название, создание, изменение и привязки к CRM. Отчётный select не
 * раздувается — у дайджеста свой.
 */
export const KPI_DIGEST_TASK_SELECT: readonly string[] = [
    ...REPORT_TASK_SELECT,
    'TITLE',
    'CREATED_DATE',
    'CHANGED_DATE',
    'UF_CRM_TASK',
];

/** Ссылка на задачу в Битриксе (карточка у ответственного). */
export const digestTaskUrl = (
    domain: string,
    responsibleId: number,
    taskId: number,
): string =>
    `https://${domain}/company/personal/user/${responsibleId}/tasks/task/view/${taskId}/`;

/** Страница списка задач за числом. */
export const KPI_DIGEST_TASKS_PAGE_SIZE_DEFAULT = 50;
export const KPI_DIGEST_TASKS_PAGE_SIZE_MAX = 100;

/** Контексты сообщений об ошибках полноты батча. */
export const KPI_DIGEST_TASKS_BATCH_CONTEXT = 'дайджест: задачи дня' as const;
export const KPI_DIGEST_TASK_HISTORY_BATCH_CONTEXT =
    'дайджест: история задач' as const;
export const KPI_DIGEST_TASK_TEXTS_BATCH_CONTEXT =
    'дайджест: названия задач за числом' as const;

/**
 * Названия и привязки CRM задач страницы списка за числом, когда задачи дня
 * собраны из базы (тексты клиента в базе не храним): `tasks.task.list` по
 * `ID: [...]` — до 50 номеров на команду, одной пачкой, интерактивом.
 */
export const KPI_DIGEST_TASK_TEXT_SELECT: readonly string[] = [
    'ID',
    'TITLE',
    'UF_CRM_TASK',
];
export const KPI_DIGEST_TASK_TEXTS_CHUNK = 50;
/** Кэш названий задач — только Redis, сутки. */
export const KPI_DIGEST_TASK_TEXT_TTL_SECONDS = 24 * 60 * 60;
/** Источник вызовов дочитки названий (журнал и тревоги). */
export const KPI_DIGEST_TASK_TEXTS_CALL_SOURCE =
    'kpi-digest:task-texts' as const;
/** Название задачи, которую Битрикс не отдал (удалена, нет доступа). */
export const digestTaskTitleFallback = (taskId: number): string =>
    `Задача №${taskId}`;

/** Предупреждения дайджеста (клиентский текст — без кодов). */
export const KPI_DIGEST_TASKS_WARNINGS = {
    HISTORY_TRUNCATED:
        'История задач прочитана не полностью — «С утра» и «Хоть раз за ' +
        'день» занижены. Повторите запрос позже: прочитанная история ' +
        'сохраняется.',
    PAGES_TRUNCATED:
        'У части сотрудников задач больше лимита выгрузки — числа по ' +
        'задачам занижены.',
    UNAVAILABLE: (message: string): string =>
        `Задачи дня недоступны: ${message}`,
} as const;
