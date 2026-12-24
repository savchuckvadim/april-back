/**
 * Константы загрузки хранилища показателей KPI по дням (этап 1а):
 * предохранители выгрузки, троттлинг, замок, ночной слот, паузы, сверка.
 * Коды полей и пунктов — только из реестров portal-lib.
 */
import type { AiLocalSlot } from '@lib/sales-ai-analytics';

/**
 * Предохранитель выгрузки: gsirk — ~850 записей в день, запас в 20 раз.
 * Полная загрузка дня с большим total — ошибка сразу (по первой странице);
 * дочитка читает порциями такого размера.
 */
export const DAY_STORE_ELEMENTS_CAP = 20_000;

/** Сколько порций дочитка читает за запуск; остальное — в следующий. */
export const DAY_STORE_TOP_UP_MAX_PORTIONS = 5;

/**
 * Попытка за сегодня (полная загрузка или дочитка, удачная или нет) — не
 * чаще раза в 5 минут на портал.
 */
export const DAY_STORE_TODAY_THROTTLE_MS = 5 * 60 * 1000;

/**
 * Окно правок дочитки: от курсора минус запас. Фильтр TIMESTAMP_X пишется
 * в МЕСТНОМ времени портала, а Битрикс понимает его в поясе пользователя
 * приложения, если у того в профиле задан личный пояс. Запас — по поясу
 * пользователя приложения (`user.current`, поле TIME_ZONE):
 * - личный пояс задан (известное имя IANA) — |смещение пользователя −
 *   смещение портала| на момент запроса + SAFE (15 минут: неточность часов
 *   и TIMESTAMP_X);
 * - пояс не задан (пусто, null) — прежние 6 часов: документация молчит, а
 *   Битрикс умеет брать пояс браузера (TIME_ZONE_OFFSET), узкий запас
 *   молча терял бы правки до ночной перечитки;
 * - пояс не известен (сбой, нет поля, имя не знакомо) — тоже 6 часов,
 *   худший сдвиг по стране.
 * Повтор правок безвреден: запись по разнице.
 */
export const DAY_STORE_TOP_UP_MARGIN_MS = 6 * 60 * 60 * 1000;
export const DAY_STORE_TOP_UP_SAFE_MARGIN_MS = 15 * 60 * 1000;

/** Пояс пользователя приложения для запаса окна: личный, не задан, не известен. */
export const DAY_STORE_TOP_UP_ZONE = {
    user: 'user',
    unset: 'unset',
    unknown: 'unknown',
} as const;
export type DayStoreTopUpZone =
    (typeof DAY_STORE_TOP_UP_ZONE)[keyof typeof DAY_STORE_TOP_UP_ZONE];

/** Как называть пояс запаса в журнале дочитки. */
export const DAY_STORE_TOP_UP_ZONE_TITLES: Record<DayStoreTopUpZone, string> = {
    [DAY_STORE_TOP_UP_ZONE.user]: 'пользователь',
    [DAY_STORE_TOP_UP_ZONE.unset]: 'не задан — пояс портала',
    [DAY_STORE_TOP_UP_ZONE.unknown]: 'не известен',
};

/**
 * Пояс пользователя приложения (`user.current`) — в Redis на час на
 * портал, значение `{ ID, TIME_ZONE }`: ID узнаётся тем же вызовом, так что
 * смену учётки приложения ловит истечение часа (новый ID — новое значение).
 * «Не известен» (сбой, нет данных, нет ID) не кэшируется.
 */
export const DAY_STORE_APP_USER_ZONE_PREFIX =
    'kpi-day-store:app-user-zone' as const;
export const DAY_STORE_APP_USER_ZONE_TTL_SECONDS = 60 * 60;

/**
 * Один замок записи на портал для всех писателей: TTL 2 минуты, продление
 * каждые 30 с, пока операция идёт (замок умершего воркера освобождается за
 * 2 минуты). Джобы загрузки ждут занятый замок до 5 минут, опрос — 5 с.
 */
export const DAY_STORE_LOCK_PREFIX = 'kpi-day-store:write-lock' as const;
export const DAY_STORE_LOCK_TTL_MS = 2 * 60 * 1000;
export const DAY_STORE_LOCK_RENEW_MS = 30 * 1000;
export const DAY_STORE_LOCK_WAIT_MS = 5 * 60 * 1000;
export const DAY_STORE_LOCK_POLL_MS = 5 * 1000;

/** Ожидание замка джобами загрузки. */
export const DAY_STORE_LOCK_WAIT = {
    waitMs: DAY_STORE_LOCK_WAIT_MS,
    pollMs: DAY_STORE_LOCK_POLL_MS,
} as const;

/** Без ожидания: занят — сразу null. */
export const DAY_STORE_LOCK_NO_WAIT = { waitMs: 0, pollMs: 0 } as const;

/**
 * Вид работы под замком записи портала — в значении замка вместе с
 * моментом начала. Дочитки (записей и звонков) короткие, остальное —
 * загрузка дней: история, «Перечитать» админки, «Пересчитать» отчёта,
 * ночная задача, полная загрузка дня без вида (первый курсор дочитки).
 */
export const DAY_STORE_LOCK_KIND = {
    topUp: 'topup',
    callsTopUp: 'calls_topup',
    backfill: 'backfill',
    resync: 'resync',
    report: 'report',
    nightly: 'nightly',
    dayLoad: 'day_load',
} as const;
export type DayStoreLockKind =
    (typeof DAY_STORE_LOCK_KIND)[keyof typeof DAY_STORE_LOCK_KIND];

/** Как называть вид работы под замком в журнале. */
export const DAY_STORE_LOCK_KIND_TITLES: Record<DayStoreLockKind, string> = {
    [DAY_STORE_LOCK_KIND.topUp]: 'дочитка',
    [DAY_STORE_LOCK_KIND.callsTopUp]: 'дочитка звонков',
    [DAY_STORE_LOCK_KIND.backfill]: 'загрузка истории',
    [DAY_STORE_LOCK_KIND.resync]: 'перечитка из админки',
    [DAY_STORE_LOCK_KIND.report]: 'перечитка по «Пересчитать»',
    [DAY_STORE_LOCK_KIND.nightly]: 'ночная задача',
    [DAY_STORE_LOCK_KIND.dayLoad]: 'загрузка дня',
};

/** Короткая работа: её путь отчёта ждёт, а не уходит сразу в Битрикс. */
export const DAY_STORE_LOCK_SHORT_KINDS: readonly DayStoreLockKind[] = [
    DAY_STORE_LOCK_KIND.topUp,
    DAY_STORE_LOCK_KIND.callsTopUp,
];

/**
 * Перечитка дней по просьбе человека: «Пересчитать» отчёта и «Перечитать»
 * админки. Пока она держит замок, свежей удачной дочитке не верят — в
 * хранилище ещё не перечитанные числа (отчёт из Битрикса, как до df8290f9).
 */
export const DAY_STORE_LOCK_REREAD_KINDS: readonly DayStoreLockKind[] = [
    DAY_STORE_LOCK_KIND.report,
    DAY_STORE_LOCK_KIND.resync,
];

/**
 * Путь отчёта: замок держит соседняя дочитка — ждём её не дольше 15 с
 * (опрос 0,5 с); держит долгая работа или старое значение без вида — не
 * ждём, отчёт из Битрикса («идёт загрузка»).
 */
export const DAY_STORE_LOCK_REPORT_WAIT_MS = 15 * 1000;
export const DAY_STORE_LOCK_REPORT_POLL_MS = 500;
export const DAY_STORE_LOCK_REPORT_WAIT = {
    waitMs: DAY_STORE_LOCK_REPORT_WAIT_MS,
    pollMs: DAY_STORE_LOCK_REPORT_POLL_MS,
    whileHeldBy: DAY_STORE_LOCK_SHORT_KINDS,
} as const;

/**
 * Отчёт и дочитка (записи; звонки — если период задевает сегодня).
 * Последняя удачная дочитка за сегодня не старше 15 минут — отчёт верит
 * хранилищу сразу (старше 5 минут — ещё и дочитка в фоне для следующего
 * отчёта). Свежей нет — отчёт ждёт дочитку не дольше 20 с, не успела —
 * отчёт из Битрикса, а дочитка доходит в фоне. Соседнюю дочитку под
 * замком путь отчёта ждёт 15 с — внутри этих 20 с.
 */
export const DAY_STORE_REPORT_FRESH_TOP_UP_MS = 15 * 60 * 1000;
export const DAY_STORE_REPORT_TOP_UP_WAIT_MS = 20 * 1000;

/**
 * Закрытый период (конец раньше сегодня по поясу портала): дочитка не
 * успела за 20 с — отчёт ждёт её дальше, всего до 90 с, а не считает
 * весь период из Битрикса параллельно с ней (16.12, garantservisvoronezh:
 * полный счёт закрытого периода дольше минуты). Не успела и за 90 с или
 * упала — из Битрикса. Ожидание держит слот очереди отчёта; запросов в
 * Битрикс от имени отчёта в это время нет (дочитка — фоном).
 */
export const DAY_STORE_REPORT_CLOSED_TOP_UP_MAX_WAIT_MS = 90 * 1000;

/**
 * Источник вызовов дочитки (любой запуск через реестр полётов: отчёт,
 * расписание, открытие приложения, Google-таблица): она фоновая, даже если
 * запросивший идёт интерактивом (класс из асинхронного контекста иначе
 * унаследовался бы — с его приоритетом и коротким таймаутом).
 */
export const DAY_STORE_TOP_UP_CALL_SOURCE = 'kpi-day-store:top-up' as const;

/** Причина отчёта из Битрикса, когда замок записи портала занят. */
export const DAY_STORE_BUSY_REASON = 'идёт загрузка' as const;

/**
 * Позиция части правок дочитки между запусками (начало окна и последний
 * обработанный ID) — в Redis на 7 дней; потеря ключа = окно сначала.
 */
export const DAY_STORE_TOP_UP_PROGRESS_PREFIX =
    'kpi-day-store:topup-progress' as const;
export const DAY_STORE_TOP_UP_PROGRESS_TTL_SECONDS = 7 * 24 * 60 * 60;

/** Дочитка пишет порцию транзакциями не больше стольких строк. */
export const DAY_STORE_TOP_UP_WRITE_CHUNK = 1_000;

/** Ночная задача по МЕСТНОМУ времени портала: 02:30. */
export const DAY_STORE_NIGHTLY_SLOT: AiLocalSlot = { hour: 2, minute: 30 };

/** Сколько прошлых дней ночная задача перечитывает целиком (до вчера). */
export const DAY_STORE_NIGHTLY_DAYS_BACK = 3;

/** Догон ночью: дни с ошибкой или без загрузки за столько последних дней… */
export const DAY_STORE_CATCH_UP_DAYS_BACK = 60;
/** …но не больше стольких за ночь. */
export const DAY_STORE_CATCH_UP_MAX_DAYS = 10;

/** Пауза между днями загрузки — бережём лимиты Битрикса. */
export const DAY_STORE_DAY_PAUSE_MS = 2_000;

/**
 * Защита от пустой выгрузки полной загрузки дня: прочитано 0 при лежащих
 * строках — ошибка; лежит не меньше MIN_STORED, а прочитано меньше доли
 * MIN_SHARE — тоже. Обход — только ручная перечитка с force.
 */
export const DAY_STORE_EMPTY_READ_MIN_STORED = 20;
export const DAY_STORE_EMPTY_READ_MIN_SHARE = 0.1;

/**
 * То же падение принимается не раньше чем через 12 часов после ПЕРВОЙ
 * отметки (записей действительно не стало, а не мигнул Битрикс).
 */
export const DAY_STORE_EMPTY_READ_REPEAT_AFTER_MS = 12 * 60 * 60 * 1000;

/**
 * Телефония: предел строк статистики на одну выгрузку (день или окно
 * дочитки) — больше значит сбой фильтра или аномалию; выгрузка неполная —
 * ошибка, ничего не пишется.
 */
export const DAY_STORE_CALLS_MAX_ROWS = 20_000;

/**
 * Закрытый день телефонии: уникальных строк не столько, сколько Битрикс
 * насчитал в total, — день перечитывается (всего до стольких попыток с
 * паузой), затем ошибка дня.
 */
export const DAY_STORE_CALLS_RECOUNT_ATTEMPTS = 3;
export const DAY_STORE_CALLS_RECOUNT_PAUSE_MS = 5_000;

/**
 * Отказ телефонии порталу (нет прав или тарифа): отметка «звонки
 * недоступны» на сутки — загрузки звонков в это время не идут, и тревога
 * ядра Битрикса об отказе — не чаще раза в сутки на портал.
 */
export const DAY_STORE_CALLS_UNAVAILABLE_PREFIX =
    'kpi-day-store:calls-unavailable' as const;
export const DAY_STORE_CALLS_UNAVAILABLE_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Дочитка телефонии перечитывает часы от `floor(курсор − 2 ч)`: звонок
 * попадает в статистику после окончания, длинный — позже своего начала.
 */
export const DAY_STORE_CALLS_TOP_UP_MARGIN_MS = 2 * 60 * 60 * 1000;

/**
 * День телефонии «готов», только если полная загрузка начата не раньше
 * конца дня плюс этот запас (длинный звонок попадает в статистику позже).
 */
export const DAY_STORE_CALLS_READY_GRACE_MS = DAY_STORE_CALLS_TOP_UP_MARGIN_MS;

/**
 * «Пересчитать» отчёта из хранилища перечитывает дни периода не длиннее
 * этого (квартал); длиннее — отчёт считается из Битрикса, как раньше.
 */
export const DAY_STORE_REPORT_REREAD_MAX_DAYS = 93;

/**
 * Отметка «идёт перечитка» по «Пересчитать» (портал, период, источник):
 * вторая перечитка того же периода не ставится, эфир за период не берётся
 * из хранилища. Снимает последний месяц цепочки; TTL — запас на умерший
 * воркер (до четырёх месяцев по 30 минут и очередь).
 */
export const DAY_STORE_REREAD_MARK_PREFIX = 'kpi-day-store:reread' as const;
export const DAY_STORE_REREAD_MARK_TTL_MS = 3 * 60 * 60 * 1000;

/** Тег журнала счёта отчёта из хранилища. */
export const DAY_STORE_REPORT_LOG_TAG = '[day-store report]' as const;

/**
 * Чей счёт в строках журнала отчёта: записи (отчёт KPI), звонки
 * (статистика звонков), эфир (эфир читает те же суммы телефонии) или
 * дайджест дня (часы телефонии дня по всем сотрудникам).
 */
export const DAY_STORE_REPORT_LABEL = {
    events: 'events',
    calls: 'calls',
    airtime: 'airtime',
    digest: 'digest',
} as const;
export type DayStoreReportLabel =
    (typeof DAY_STORE_REPORT_LABEL)[keyof typeof DAY_STORE_REPORT_LABEL];

/**
 * Лимит времени методов Битрикса (`time.operating` — сколько метод
 * отработал в 10-минутном окне, отказ — с 480 с): выше порога фоновая
 * загрузка ждёт сброса окна (`operating_reset_at`, не дольше 10 минут),
 * а загрузка для отчёта останавливается с исходом «повторить позже».
 */
export const DAY_STORE_BITRIX_OPERATING_LIMIT_SEC = 300;
export const DAY_STORE_BITRIX_RESET_WAIT_MAX_MS = 10 * 60 * 1000;

/** Пауза между страницами фоновых выгрузок телефонии, мс. */
export const DAY_STORE_BITRIX_PAGE_PAUSE_MS = 300;

/** Дата события раньше этого года — мусор, запись не пишется. */
export const DAY_STORE_MIN_EVENT_YEAR = 2000;

/** Пределы колонок kpi_event_facts: коды VARCHAR(40), тип клиента (20). */
export const DAY_STORE_CODE_LIMIT = 40;
export const DAY_STORE_CLIENT_TYPE_LIMIT = 20;

/** Код из строки записи (тип клиента): латиница, цифры, `_`; иное — не код. */
export const DAY_STORE_RECORD_CODE_PATTERN = /^[A-Za-z0-9_]+$/;

/** Префикс кода пункта, которого нет в слепке портала: `#<bitrixId>`. */
export const DAY_STORE_UNKNOWN_ITEM_PREFIX = '#' as const;

/**
 * «К исполнению» сверяется, только если подряд загруженные полные дни
 * начинаются не позже стольких дней до начала периода (записи плана
 * делаются заранее).
 */
export const DAY_STORE_CHECK_DUE_HISTORY_DAYS = 90;

/** Сколько расхождений сверки показывать в журнале. */
export const DAY_STORE_CHECK_SAMPLE_SIZE = 10;

/** Метки строк журнала. */
export const DAY_STORE_LOG_TAG = '[day-store]' as const;
export const DAY_STORE_CHECK_LOG_TAG = '[day-store check]' as const;

/** Контекст сообщений об ошибках полноты батча. */
export const DAY_STORE_BATCH_CONTEXT = 'хранилище KPI:' as const;
