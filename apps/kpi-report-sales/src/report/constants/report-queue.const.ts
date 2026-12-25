/**
 * Константы очереди/кэша KPI-отчёта и статистики звонков.
 * Никаких magic strings в остальном коде модуля (правило pbx-typing);
 * runtime-массивы as const переиспользуются в @IsIn и Swagger enum.
 */

/** Пространства AppCache (инспекция: POST /app-cache/list { app }). */
export const KPI_REPORT_CACHE_APP = 'kpi-report' as const;

export const CALLING_STAT_CACHE_APP = 'calling-stat' as const;

/**
 * Источники и описания работы очереди отчёта для журнала Битрикса и тревог.
 * Результат ждёт человек (он нажал кнопку), поэтому паузу после тяжёлых
 * ответов ядро делает только вблизи лимита времени метода.
 */
export const KPI_REPORT_CALL_SOURCES = {
    report: 'queue:kpi-report',
    calling: 'queue:kpi-calling-statistic',
} as const;

export const KPI_REPORT_CALL_OPERATIONS = {
    report: 'Отчёт KPI продаж',
    calling: 'Статистика звонков KPI',
} as const;

/**
 * Версия формата ключей — входит в ключ (дешёвая инвалидация).
 * v2 (09.12.2026): у заявки с сайта свои колонки и она входит в сводные
 * «План»/«Результативные» — закрытые месяцы в кэше v1 (180 суток) считали
 * иначе и не должны выдаваться за актуальные.
 * v3 (10.12.2026): колонка «Поставка» (ev_supply_done) на всех порталах с
 * этим типом события, без настройки — закрытые месяцы в кэше v2 её не
 * содержат. Отдельные колонки звонков по решению версию не меняют: у них
 * свой хвост ключа.
 */
export const KPI_REPORT_CACHE_VERSION = 'v3' as const;

/**
 * Версия ключей статистики звонков — своя: формат её результата не менялся,
 * и смена версии отчёта не должна выбрасывать её долгий кэш закрытых месяцев.
 */
export const CALLING_STAT_CACHE_VERSION = 'v1' as const;

/**
 * Хвост ключа кэша/jobId отчёта, посчитанного с показателями «К исполнению»
 * (настройка портала report_view_due_enabled). Состав колонок разный —
 * разный и ключ: после переключения настройки долгий кэш закрытых месяцев
 * не выдаёт отчёт без (или с) этими колонками за актуальный.
 * due2 (25.12.2026): предохранитель выборки поднят с 5 000 до 20 000 записей
 * на сотрудника — закрытые месяцы под прежним хвостом `due` (180 суток)
 * могли лежать с заниженным показателем. Отчётов без этих колонок смена не
 * касается, поэтому меняется хвост, а не версия всех ключей.
 */
export const KPI_REPORT_KEY_VARIANT_DUE = 'due2' as const;

/**
 * Хвост ключа кэша/jobId отчёта с отдельными колонками звонков по решению
 * (настройка портала report_view_decision_calls) — по той же причине, что
 * и KPI_REPORT_KEY_VARIANT_DUE. Без настройки ключ прежний: версия кэша
 * не меняется.
 */
export const KPI_REPORT_KEY_VARIANT_DECISION_CALLS = 'dc' as const;

/** Хвост ключа отчёта с колонкой «Просрочено (задачи)» (report_view_tasks_overdue). */
export const KPI_REPORT_KEY_VARIANT_TASKS_OVERDUE = 'to' as const;

/**
 * Вид записи кэша «Просрочено (задачи)» закрытого периода (отдельно от
 * конверта отчёта, `buildKpiTasksOverdueKey`).
 */
export const KPI_REPORT_KEY_TASKS_OVERDUE = 'tasks-overdue' as const;

/**
 * Хвост ключа отчёта с колонками «Взято в работу» (report_view_taken_to_work;
 * коммерция не по умолчанию — за хвостом её коды) и «На решение»
 * (report_view_sent_to_decision). Без настроек ключ прежний.
 */
export const KPI_REPORT_KEY_VARIANT_TAKEN_TO_WORK = 'tw' as const;
export const KPI_REPORT_KEY_VARIANT_SENT_TO_DECISION = 'sd' as const;

/**
 * Приставка хвоста ключа отчёта с подколонками признаков и типа клиента
 * (report_view_tag_columns, report_view_client_type_split): за ней — хэш
 * набора. Без настроек хвоста нет — ключ и версия кэша прежние.
 */
export const KPI_REPORT_KEY_VARIANT_BREAKDOWNS = 'bd' as const;

/**
 * Хвост ключа отчёта и статистики звонков портала в режиме хранилища
 * показателей по дням `on` (числа могут быть из хранилища): переключение
 * режима не выдаёт результат другого источника. Режим не `on` — хвоста
 * нет, ключи прежние.
 */
export const REPORT_KEY_VARIANT_DAY_STORE = 'ds' as const;

/**
 * Режим хранилища `on`: «Пересчитать» (forceRefresh) ставится тем же jobId,
 * что и обычная задача (ждущая обычная удаляется — один расчёт на нажатие).
 * Только если обычная уже выполняется — пересчёт идёт своей задачей с этим
 * хвостом, а на ключ результата ставится отметка «идёт пересчёт»
 * (`REPORT_RECOUNT_*`). Режим не `on` — постановка как раньше.
 */
export const REPORT_JOB_ID_FORCE_SUFFIX = ':force' as const;

/**
 * Отметка «идёт пересчёт» на ключ результата (значение — id задачи
 * пересчёта): пока она есть, опрос без «Пересчитать» обычную задачу не
 * ставит (ответ queued), а выполняющаяся обычная задача не пишет кэш и не
 * шлёт «готово» поверх. Снимает её только своя задача пересчёта. Метка
 * поколения — момент нажатия: обычная задача, начатая раньше, не пишет
 * результат и после снятия отметки.
 */
export const REPORT_RECOUNT_MARK_PREFIX = 'kpi-report:recount' as const;
export const REPORT_RECOUNT_GENERATION_PREFIX =
    'kpi-report:recount-generation' as const;

/** Самый долгий расчёт отчёта одной попытки — для TTL отметки пересчёта. */
export const REPORT_RECOUNT_COMPUTE_MAX_MS = 15 * 60 * 1000;

/**
 * Предохранитель выборки записей для подколонок: на одного сотрудника и
 * одну колонку-источник за период. Больше — учитываются первые строки,
 * в журнал — предупреждение (подколонка занижена, отчёт не падает).
 */
export const KPI_REPORT_BREAKDOWN_ROWS_CAP = 5_000;

/**
 * Предохранитель чтения задач для «Просрочено (задачи)»: страниц по 50 на
 * сотрудника за период. Больше — учитываются первые, предупреждение.
 */
export const KPI_REPORT_TASKS_PAGES_CAP = 40;

/**
 * Команд-счётчиков задач (`KpiTasksCounter`, по команде на сотрудника) в
 * одной пачке батча — лимит Битрикса на батч; пачки идут последовательно.
 */
export const KPI_TASKS_COUNT_CHUNK = 50;

/**
 * Предохранитель объёма выборки «К исполнению» на одного сотрудника за
 * период: больше — учитываются первые строки, в журнал — предупреждение
 * (показатель занижен, но отчёт не падает). За несколько месяцев у одного
 * человека бывает и 5,5 тысяч планов (Воронеж, сентябрь–декабрь 2026) —
 * запас вчетверо; больше — аномалия портала, а не рабочий случай.
 */
export const KPI_REPORT_DUE_ROWS_CAP = 20_000;

/** Контексты сообщений о полноте батчей отчёта. */
export const KPI_REPORT_BATCH_CONTEXT = 'KPI-отчёт' as const;
export const KPI_REPORT_DUE_BATCH_CONTEXT = 'KPI-отчёт: к исполнению' as const;
export const KPI_REPORT_BREAKDOWN_BATCH_CONTEXT =
    'KPI-отчёт: подколонки признаков и типа клиента' as const;
export const KPI_REPORT_TAG_INDICATORS_BATCH_CONTEXT =
    'KPI-отчёт: «Взято в работу» и «На решение»' as const;
export const KPI_REPORT_TASKS_BATCH_CONTEXT =
    'KPI-отчёт: просроченные задачи' as const;

/**
 * TTL ready-конверта ОТКРЫТОГО периода (задевает текущий месяц):
 * ТРАНСПОРТНЫЙ БУФЕР доставки очереди, а НЕ кэш (решение 2026-07-30:
 * счётчики берутся одной цифрой за период, долгоживущий кэш скрывал бы
 * правки данных). Буфер нужен, чтобы поллинг/повторный POST забрал
 * результат воркера. Закрытый период — см. KPI_CLOSED_PERIOD_TTL_SECONDS.
 */
export const KPI_RESULT_TTL_SECONDS = 180;

/**
 * TTL ready-конверта ЗАКРЫТОГО периода (целиком в прошлых месяцах):
 * долгий кэш по решению владельца 2026-11-25 (180 суток). Сам не
 * пересчитывается — обновляется только запросом с forceRefresh: true
 * (кнопка «Пересчитать»): контроллер сразу удаляет прежний конверт, чтобы
 * поллинг не выдал старый результат за свежий, воркер записывает новый.
 * Сброс кэша портала — общая ручка `POST /app-cache/reset { app, domain }`
 * для пространств KPI_REPORT_CACHE_APP и CALLING_STAT_CACHE_APP, отдельная
 * ручка не нужна.
 */
export const KPI_CLOSED_PERIOD_TTL_SECONDS = 180 * 24 * 3600;

/** TTL error-конверта: ломает вечный queued у поллинга, гасит crash-loop. */
export const KPI_RESULT_ERROR_TTL_SECONDS = 120;

/**
 * События WS (kpi-report:done — имя, исторически ожидаемое фронтом).
 * kpi-report:partial — промежуточный ответ отчёта (только задаче с
 * `progressive`): тело как у done, плюс status, dataAsOf и pending.
 */
export const KPI_REPORT_WS_EVENTS = {
    REPORT_DONE: 'kpi-report:done',
    REPORT_PARTIAL: 'kpi-report:partial',
    REPORT_ERROR: 'kpi-report:error',
    CALLING_DONE: 'kpi-report:calling-statistic:done',
    CALLING_ERROR: 'kpi-report:calling-statistic:error',
} as const;

/** Статусы ответа очереди. */
export const KPI_QUEUE_RESPONSE_STATUSES = [
    'ready',
    'queued',
    'error',
] as const;
export type KpiQueueResponseStatus =
    (typeof KPI_QUEUE_RESPONSE_STATUSES)[number];

/**
 * Режим запроса: 'sync' (default, легаси — расчёт в HTTP-запросе для
 * старого фронта) | 'queue' (очередь + WS/поллинг). Тот же дискриминатор,
 * что в kpi-airtime.
 */
export const KPI_REQUEST_MODES = ['sync', 'queue'] as const;
export type KpiRequestMode = (typeof KPI_REQUEST_MODES)[number];

/**
 * Сколько чтение «Просрочено (задачи)» на пути хранилища ждёт ответа
 * Битрикса на ОДНО обращение, мс. Только это чтение — интерактив (16.12):
 * на пути хранилища человек ждёт только задачи; без пауз фона после
 * тяжёлого ответа и с приоритетом в ограничителе. Остальная работа отчёта
 * и дочитка — фон с паузами (лимит времени методов Битрикса — 480 с за 10
 * минут). Таймаут интерактива по умолчанию (30 с) короток для раунда задач
 * на загруженном портале (garantservisvoronezh: ~20 с), поэтому свой — как
 * у отчёта менеджера в event-sales (90 с), с запасом.
 */
export const KPI_REPORT_BITRIX_TIMEOUT_MS = 120_000;

/** Источник вызовов чтения задач на пути хранилища (журнал и тревоги). */
export const KPI_REPORT_TASKS_CALL_SOURCE = 'kpi-report:tasks-overdue' as const;

/** Метка строк журнала расчёта отчёта («просрочки задач N мс (база|Битрикс)»). */
export const KPI_REPORT_LOG_TAG = '[report]' as const;

/** Ретраи job'ов отчёта: backoff больше окна восстановления лимитера. */
export const KPI_JOB_ATTEMPTS = 2;
export const KPI_JOB_BACKOFF_DELAY_MS = 30_000;

/**
 * TTL отметки «идёт пересчёт»: на все попытки задачи пересчёта (расчёт и
 * пауза повтора); продлевается, когда задача берётся в работу и при
 * повторе. Метка поколения живёт дольше — пока может идти обычная задача,
 * начатая до нажатия.
 */
export const REPORT_RECOUNT_MARK_TTL_MS =
    KPI_JOB_ATTEMPTS *
    (REPORT_RECOUNT_COMPUTE_MAX_MS + KPI_JOB_BACKOFF_DELAY_MS);
export const REPORT_RECOUNT_GENERATION_TTL_MS = 2 * REPORT_RECOUNT_MARK_TTL_MS;

/**
 * Набор сокетов, ждущих результат ключа (отчёт, звонки, дайджест): одинаковые
 * запросы схлопываются в одну задачу, а «готово» нужно всем вкладкам.
 * Сортированное множество Redis (общее для всех узлов): член — id сокета,
 * вес — когда он перестаёт считаться ждущим. Ключ —
 * `<приставка>:<пространство кэша>:<портал>:<ключ результата>`.
 */
export const REPORT_WAITERS_PREFIX = 'kpi-report:waiters' as const;

/**
 * Сколько сокет считается ждущим после запроса: на все попытки задачи
 * (расчёт и пауза повтора), как отметка пересчёта. Каждый опрос того же
 * сокета продлевает срок.
 */
export const REPORT_WAITERS_TTL_MS = REPORT_RECOUNT_MARK_TTL_MS;
