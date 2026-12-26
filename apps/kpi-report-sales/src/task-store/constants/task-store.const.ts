/**
 * Загрузка хранилища задач группы обзвона из Битрикса (задача 5, часть B;
 * решения владельца 18.12 и 22.12.2026): три прохода (полная перечитка раз
 * в неделю ночью, перечитка открытых каждую ночь, дочитка днём по
 * интервалу), замок портала, расписание, повторы после занятой полосы.
 * Никаких чисел и строк руками в остальном коде модуля.
 */
import type { AiLocalSlot } from '@lib/sales-ai-analytics';
import {
    KPI_TASK_STORE_JOB_KIND,
    KPI_TASK_STORE_TRIGGER,
    type KpiTaskStoreJobKind,
    type KpiTaskStoreTrigger,
} from '@lib/kpi-task-store';

/** Метод списка задач (для защиты по лимиту времени метода и журнала). */
export const KPI_TASK_STORE_TASKS_METHOD = 'tasks.task.list' as const;

/**
 * Поля задачи в хранилище — только номера, даты и статус: без TITLE,
 * DESCRIPTION и UF_CRM_TASK (тексты клиента в базе не храним). STATUS —
 * запасной ключ статуса, как в прежних путях отчёта и дайджеста: снятые
 * ответы `tasks.task.list` несут `status`, а есть ли в них `realStatus`,
 * не проверено — без статуса строку не записать.
 */
export const KPI_TASK_STORE_SELECT: readonly string[] = [
    'ID',
    'GROUP_ID',
    'RESPONSIBLE_ID',
    'REAL_STATUS',
    'STATUS',
    'CREATED_DATE',
    'DEADLINE',
    'CLOSED_DATE',
    'CHANGED_DATE',
];

/**
 * Наименьший правдоподобный год даты задачи: раньше — «нулевая» дата
 * Битрикса (0000-00-00 у старых задач) или опечатка в годе (0203 вместо
 * 2026). Такие даты в хранилище пишутся пустыми, срок — началом этого года.
 */
export const KPI_TASK_STORE_MIN_YEAR = 2000;

/** Начало `KPI_TASK_STORE_MIN_YEAR` (UTC, мс) — самый ранний срок в хранилище. */
export const KPI_TASK_STORE_MIN_MOMENT_MS = Date.UTC(
    KPI_TASK_STORE_MIN_YEAR,
    0,
    1,
);

/** Сколько id в одном фильтре `ID: [...]` (страница Битрикса — 50). */
export const KPI_TASK_STORE_BY_ID_CHUNK = 50;

/**
 * Запас дочитки: `>=CHANGED_DATE` берётся от курсора минус 10 минут —
 * правки, записанные Битриксом с запозданием, не теряются.
 */
export const KPI_TASK_STORE_DELTA_MARGIN_MS = 10 * 60 * 1000;

/**
 * Запас курсора после полной перечитки: курсор = момент НАЧАЛА прохода
 * минус 10 минут (проход идёт минуты — правки ранних id за это время
 * иначе потерялись бы).
 */
export const KPI_TASK_STORE_FULL_CURSOR_MARGIN_MS = 10 * 60 * 1000;

/**
 * Предохранитель дочитки по расписанию: 100 страниц (5000 изменённых
 * задач). Упёрлись — курсор СБРАСЫВАЕТСЯ (пустой курсор при полной загрузке
 * = «курсор отстал»): до полной перечитки дочиток нет ни по расписанию, ни
 * на входе, потребители сразу идут прежним путём, ночью — полная.
 */
export const KPI_TASK_STORE_DELTA_MAX_PAGES = 100;

/**
 * Предохранитель короткой дочитки на входе: 20 страниц (1000 изменённых
 * задач, ≈10 с — в 15 с ожидания человека). Упёрлась — «не удалась», курсор
 * не трогаем: дочитает фон по расписанию со своим пределом.
 */
export const KPI_TASK_STORE_ENTRY_DELTA_MAX_PAGES = 20;

/** Начало текста ошибки дочитки, упёршейся в предохранитель. */
export const KPI_TASK_STORE_DELTA_OVERFLOW_ERROR =
    'дочитка упёрлась в предохранитель страниц' as const;

/**
 * Предохранитель полной перечитки и перечитки открытых: 4000 страниц
 * (200 тысяч задач — в разы больше самого большого портала). Упёрлись —
 * ничего не удаляем, статус «ошибка».
 */
export const KPI_TASK_STORE_RELOAD_MAX_PAGES = 4_000;

/** Пауза между страницами ночных перечиток, мс: фон уступает людям. */
export const KPI_TASK_STORE_RELOAD_PAGE_PAUSE_MS = 300;

/** Замок записи портала в Redis: SET NX PX с продлением, снятие своим токеном. */
export const KPI_TASK_STORE_LOCK_PREFIX = 'kpi-task-store:lock' as const;
export const KPI_TASK_STORE_LOCK_TTL_MS = 2 * 60 * 1000;
export const KPI_TASK_STORE_LOCK_RENEW_MS = 30 * 1000;

/** Кто держит замок — словами для журнала. */
export const KPI_TASK_STORE_KIND_TITLES: Record<KpiTaskStoreJobKind, string> = {
    [KPI_TASK_STORE_JOB_KIND.delta]: 'дочитка',
    [KPI_TASK_STORE_JOB_KIND.openReload]: 'перечитка открытых',
    [KPI_TASK_STORE_JOB_KIND.fullReload]: 'полная перечитка',
};

/** Кто поставил проход — словами для журнала. */
export const KPI_TASK_STORE_TRIGGER_TITLES: Record<
    KpiTaskStoreTrigger,
    string
> = {
    [KPI_TASK_STORE_TRIGGER.schedule]: 'по расписанию',
    [KPI_TASK_STORE_TRIGGER.nightly]: 'ночь',
    [KPI_TASK_STORE_TRIGGER.admin]: 'из админки',
};

/**
 * Метка последней дочитки по расписанию в Redis: интервал считается от неё,
 * а не от любой записи строки состояния — дочитки на входе не отодвигают
 * дочитку по расписанию (и прогрев истории после неё), пропуск тоже
 * попытка. Живёт двое суток (интервал — не больше суток).
 */
export const KPI_TASK_STORE_SCHEDULE_MARK_PREFIX =
    'kpi-task-store:scheduled-delta' as const;
export const KPI_TASK_STORE_SCHEDULE_MARK_TTL_MS = 2 * 24 * 60 * 60 * 1000;

/** Тик расписания — раз в минуту, один раз на кластер. */
export const KPI_TASK_STORE_CRON = '* * * * *' as const;
export const KPI_TASK_STORE_CRON_NAME = 'kpi-task-store-tick' as const;

/**
 * Ночной проход — 03:30 по поясу портала (после ночной задачи хранилища
 * дней в 02:30).
 */
export const KPI_TASK_STORE_NIGHT_SLOT: AiLocalSlot = { hour: 3, minute: 30 };

/** Ночь на воскресенье (ISO-день недели 7) — полная перечитка. */
export const KPI_TASK_STORE_FULL_WEEKDAY = 7;

/** Полная перечитка старше 7 суток — ночью снова полная. */
export const KPI_TASK_STORE_FULL_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Дочитка начинается за час до начала рабочего дня портала. */
export const KPI_TASK_STORE_DAY_LEAD_MS = 60 * 60 * 1000;

/**
 * Запас на «дрейф» минутного тика: попытка в 10:00:05, тик 10:15:00 пришёл
 * чуть раньше интервала — не ждём лишнюю минуту.
 */
export const KPI_TASK_STORE_TICK_SLACK_MS = 30 * 1000;

/**
 * Повтор ночного прохода и кнопки админки, если фоновая полоса или замок
 * портала заняты: через минуту, не больше 30 раз (полчаса).
 */
export const KPI_TASK_STORE_BUSY_RETRY_DELAY_MS = 60 * 1000;
export const KPI_TASK_STORE_BUSY_RETRY_MAX = 30;

/** Источники и описание вызовов Битрикса (фон и вход человека). */
export const KPI_TASK_STORE_CALL_SOURCE = 'queue:kpi-task-store' as const;
export const KPI_TASK_STORE_CALL_OPERATION =
    'Хранилище задач KPI: загрузка задач группы обзвона';
export const KPI_TASK_STORE_CALENDAR_CALL_SOURCE =
    'kpi-task-store:schedule' as const;
export const KPI_TASK_STORE_ENTRY_CALL_SOURCE =
    'kpi-task-store:entry-delta' as const;

/**
 * Прогрев истории задач для дайджеста после дочитки по расписанию: не
 * больше 200 вызовов истории за раз (4 пачки); остаток — следующей
 * дочиткой (прочитанное уже в кэше).
 */
export const KPI_TASK_STORE_WARM_UP_HISTORY_CAP = 200;

/** Короткая дочитка на входе (отчёт, дайджест, лист): ждём не дольше 15 с. */
export const KPI_TASK_STORE_ENTRY_WAIT_MS = 15 * 1000;

/**
 * Сколько короткая дочитка ждёт замок, пока его держит соседняя дочитка: 12 с
 * — из 15 с ожидания человека остаётся время на свой запрос.
 */
export const KPI_TASK_STORE_ENTRY_LOCK_WAIT_MS = 12 * 1000;

/** Как часто короткая дочитка спрашивает замок, пока его держит другая дочитка. */
export const KPI_TASK_STORE_ENTRY_LOCK_POLL_MS = 250;
