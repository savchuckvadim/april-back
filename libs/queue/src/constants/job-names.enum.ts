export enum JobNames {
    //event sales
    EVENT_COLD_CALL = 'cold-call',
    /**
     * Холодный старт v2 (cold-hook-v2, 02.09.2026): своё имя джоба, иначе
     * оба модуля подписались бы на одно silence-событие и обработали бы
     * каждое окно тишины дважды.
     */
    EVENT_COLD_CALL_V2 = 'cold-call-v2',
    /**
     * Окно тишины запусков прозвона из сущности (gsr, Бот Манго; модуль
     * `apps/event-sales/src/pozvon`). Своё имя: иначе на одно silence-событие
     * подписались бы и прозвон, и холодный обзвон.
     *
     * Очередь и касса у прозвона СВОИ, не общие с ХО (решение владельца
     * 23.12.2026 — модуль должен удаляться целиком). Цена решения: прозвон
     * и окно ХО по одному клиенту могут пойти одновременно — редкий случай,
     * принят осознанно.
     */
    EVENT_POZVON_ENTITY = 'pozvon-entity',
    /**
     * Окно тишины холодного обзвона ТМЦ (модуль
     * `apps/event-sales/src/cold-hook-tmc`). Своё имя: иначе окно ТМЦ
     * обработал бы и обзвон отдела продаж.
     */
    EVENT_COLD_CALL_TMC = 'cold-call-tmc',
    EVENT_SALES_FLOW = 'event-sales-flow',
    /** Сайд-flow ЗПР: создание/закрытие элементов смарта «Звонки По решению». */
    EVENT_SALES_ZPR_FLOW = 'event-sales-zpr-flow',
    /** Сайд-flow презентаций: создание/закрытие элементов смарта «Презентации». */
    EVENT_SALES_PRESENTATION_FLOW = 'event-sales-presentation-flow',

    //sales-хуки: одно и то же имя служит и именем silence-события
    //(silence:<job> в event-silent), и именем джобы в EVENT_SALES_HOOK_OPS
    SALES_HOOK_LEAD_TO_WORK = 'sales-hook-lead-to-work',
    SALES_HOOK_MERGE_DUPLICATES = 'sales-hook-merge-duplicates',
    SALES_HOOK_TRANSFER_WORK = 'sales-hook-transfer-work',
    SALES_HOOK_REJECT_BUFFER = 'sales-hook-reject-buffer',
    //нормализатор ручной конвертации: onCrmDealAdd → self-healing графа связей
    SALES_HOOK_CONVERT_NORMALIZER = 'sales-hook-convert-normalizer',
    //глубокая проверка дублей из сущности + красивый итог в её timeline
    SALES_HOOK_DUPLICATE_CHECK = 'sales-hook-duplicate-check',
    //принятие заявки менеджером (вебхук робота — через silence от бурстов)
    SALES_HOOK_LEAD_ACCEPT = 'sales-hook-lead-accept',
    //клиент из лида: голый лид → контакт/компания, привязка к сделке
    SALES_HOOK_LEAD_CLIENT = 'sales-hook-lead-client',
    //присоединить сделку-дубль к основной/компании клиента без удаления
    SALES_HOOK_JOIN_TO_MAIN = 'sales-hook-join-to-main',

    //mail
    MAIL_SEND_AUTH = 'mail-send-auth',

    //konstructor sales
    DOCUMENT_SUPPLY_REPORT = 'generate-supply-report',
    ZAKUPKI_OFFER_GENERATE = 'zakupki-offer-generate',
    OFFER_GENERATE = 'offer-generate',
    /** Генерация КП v2: несколько участников (варианты комплекта). Своё имя джобы — старый путь генерации не трогаем. */
    OFFER_GENERATE_MULTI = 'offer-generate-multi',

    //sales report
    SALES_KPI_REPORT_GENERATE = 'sales-kpi-report-generate',
    SALES_USER_REPORT_GENERATE = 'sales-user-report-generate',
    //счётная статистика звонков (6 бакетов × N сотрудников, result_total)
    SALES_CALLING_STATISTIC = 'sales-calling-statistic',
    //дневной дайджест ОП (kpi-report-sales/digest): партиции дня по порталу
    SALES_DIGEST_GENERATE = 'sales-digest-generate',
    //планы по дням (kpi-report-sales/plans/by-day): зеркало плана по нормам на
    //текущий период задания плана (месяц/квартал/год) в поля пользователя
    //UF_USR_A_SALES_PLAN_* — после правки нормы, сохранения старым окном,
    //смены периода в конфиге, по ручке mirror/run и каждую ночь; обработчик
    //без своего цикла (concurrency 0) — задачу берут циклы остальных
    SALES_KPI_PLAN_MIRROR = 'sales-kpi-plan-mirror',
    //хранилище показателей KPI по дням (очередь KPI_DAY_STORE, воркер в
    //kpi-report-sales/day-store): одно имя на все задачи — загрузка дней,
    //история цепочкой, ночная задача, сверка; вид задачи — в data.kind,
    //один обработчик — одна задача за раз на инстанс
    KPI_DAY_STORE_TASK = 'kpi-day-store-task',
    //хранилище задач группы обзвона (очередь KPI_TASK_STORE, воркер в
    //kpi-report-sales/task-store): одно имя на все проходы — дочитка
    //(delta), перечитка открытых (open-reload), полная (full-reload); вид
    //прохода — в data.kind, один обработчик — одна задача за раз на инстанс
    KPI_TASK_STORE_TASK = 'kpi-task-store-task',
    //запись KPI в Google-таблицу клиента (очередь KPI_GOOGLE_SHEET, воркер в
    //kpi-report-sales/kpi-sheet): одно имя на запись дней и снимок
    //«просрочено на конец дня»; вид задачи — в data.kind
    KPI_GOOGLE_SHEET_TASK = 'kpi-google-sheet-task',

    //эфирное время (kpi-airtime): сбор месячной партиции по всему порталу
    //и дособор дневного диапазона текущего/краевого месяца
    AIRTIME_MONTH_PARTITION = 'airtime-month-partition',
    AIRTIME_DAY_SPAN = 'airtime-day-span',

    //sales finance (финансовая аналитика отдела продаж)
    SALES_FINANCE_CLOSED_SALES = 'sales-finance-closed-sales',
    SALES_FINANCE_HOT_CLIENTS = 'sales-finance-hot-clients',

    //«Загрузка данных» kpi-sales (очередь KPI_DATA_IMPORT): массовая
    //проверка дублей загрузки с порталом (только чтение)
    DATA_IMPORT_DUPLICATES = 'data-import-duplicates',
    //запись загрузки в Битрикс (компания → реквизит → контакты) и откат
    DATA_IMPORT_WRITE = 'data-import-write',
    DATA_IMPORT_ROLLBACK = 'data-import-rollback',

    //AI-аналитика ОП (kpi-report-sales/ai-analytics, очередь
    //QueueNames.SALES_KPI_REPORT): overview/brief/snapshot/dossier —
    //тяжёлые отчёты по паттерну очередь + WS + Redis-кэш; push — утренние
    //рассылки (повестка РОПам пн 08:30, дайджест менеджерам 08:00),
    //jobId = 'ai-analytics:push:{kind}:{domain}:{date}' — дедуп по дате
    SALES_AI_ANALYTICS_OVERVIEW = 'sales-ai-analytics-overview',
    SALES_AI_ANALYTICS_BRIEF = 'sales-ai-analytics-brief',
    SALES_AI_ANALYTICS_SNAPSHOT = 'sales-ai-analytics-snapshot',
    SALES_AI_ANALYTICS_DOSSIER = 'sales-ai-analytics-dossier',
    SALES_AI_ANALYTICS_PUSH = 'sales-ai-analytics-push',
    //отчёт собственнику за период: факты + текст + модель → снапшот + кэш
    SALES_AI_ANALYTICS_OWNER_REPORT = 'sales-ai-analytics-owner-report',
    //выпуск отчёта собственнику: PDF на Диск + личные сообщения (крон 2-го рабочего дня)
    SALES_AI_ANALYTICS_OWNER_REPORT_DELIVERY = 'sales-ai-analytics-owner-report-delivery',
    //выгрузка PDF отчёта собственнику из админки: PDF в Redis на сутки
    SALES_AI_ANALYTICS_OWNER_REPORT_EXPORT = 'sales-ai-analytics-owner-report-export',
    //«обновить всё по порядку» из админки: тик сценария портала (очередь AI_ANALYTICS_ADMIN)
    SALES_AI_ANALYTICS_REFRESH_TICK = 'sales-ai-analytics-refresh-tick',

    //публичные ссылки на KPI-отчёт: фоновая регенерация снимка
    SHARE_LINK_REFRESH = 'share-link-refresh',

    //ork report
    ORK_USER_REPORT_GENERATE = 'ork-user-report-generate',
    PING = 'ping',
    // и т.д.

    //event service
    SERVICE_DEAL_MOVE_STAGES = 'service-deal-move-stages',
    SERVICE_DEAL_INIT = 'service-deal-init',
    SERVICE_DEALS_ORDER = 'service-deals-order',
    SERVICE_GENERATE_ACTS = 'service-generate-acts',
    SERVICE_CALL_EVENT = 'service-call-event',
    /** Первичное обучение + Поставка менеджеру ОРК (воркер в event-service) */
    SERVICE_ORK_SUPPLY_TASKS = 'service-ork-supply-tasks',
    /** Обработать оплату из 1С: найти счёт в журнале и отметить оплату. */
    ONEC_PAYMENT_PROCESS = 'onec-payment-process',

    OFFER_WORD_EPHEMERAL_PDF_GENERATE = 'offer-word-ephemeral-pdf-generate',

    /** Отправка сделки из конструктора: поля сделки + товарные строки в Bitrix */
    KONSTRUCTOR_DEAL_SEND = 'konstructor-deal-send',
    /** Новая сделка конструктора фоном: создать без дубля, затем записать поля и строки */
    KONSTRUCTOR_DEAL_CREATE = 'konstructor-deal-create',

    //marketplace
    MARKETPLACE_PROVISION_PRODUCT = 'marketplace-provision-product',

    //call report (AI-отчётность по звонкам): две стадии конвейера —
    //транскрибация и анализ идут отдельными джобами, чтобы транскрибация
    //звонка N+1 шла параллельно с анализом звонка N
    CALL_REPORT_TRANSCRIBE = 'call-report-transcribe',
    CALL_REPORT_ANALYZE = 'call-report-analyze',
    /** Test-retest оценщика (Фаза 3 AI-аналитики, П7): повтор выборки той же версией промпта */
    CALL_REPORT_RETEST = 'call-report-retest',
    /** Переразбор истории текущей версией промпта (этап 1B, 2026-10-19-ai-focus-plan): части с продолжением */
    CALL_REPORT_REANALYZE = 'call-report-reanalyze',
    /** Дописать поля карточек разборов из записей ais без вызова модели (кнопка в админке и ночной крон) */
    CALL_REPORT_SMART_BACKFILL = 'call-report-smart-backfill',
    /** Догнать факты v3.1 в старых разборах одним коротким вызовом модели по расшифровке (этап B4): части с продолжением */
    CALL_REPORT_FACTS_CATCHUP = 'call-report-facts-catchup',
    /** Проверка черновика методики на одном звонке из админки: один проход методики, итог в Redis */
    CALL_REPORT_METHODOLOGY_PREVIEW = 'call-report-methodology-preview',
    /** Проверка разбора на одном звонке из админки: фокус-разбор с цитатами без записи, итог в Redis */
    CALL_REPORT_ANALYSIS_PREVIEW = 'call-report-analysis-preview',
    /** Догон звонков за период из админки: подсчёт или запуск скана с окном по датам, итог в Redis */
    CALL_REPORT_CATCH_UP = 'call-report-catch-up',
    /** Повторное распознавание звонков из админки: по строке ставит заново распознавание и разбор */
    CALL_REPORT_RETRANSCRIBE = 'call-report-retranscribe',

    /** Импорт СКАП: один run-джоб на домен (скан Диска + обработка файлов с тайм-бюджетом) */
    SKAP_IMPORT_RUN = 'skap-import-run',

    /** Сервисные сигналы: обработка новых задач портала, одно задание на домен */
    SERVICE_SIGNALS_RUN = 'service-signals-run',

    /** Аудит сделок: прогон портала «как у крона» по кнопке админки */
    EVENT_SALES_DEAL_AUDIT_RUN_NOW = 'event-sales-deal-audit-run-now',

    /** «Дослать KPI» по журналу отчёта из админки: предпросмотр или запись строк KPI */
    EVENT_SALES_REPORT_KPI_RESEND = 'event-sales-report-kpi-resend',

    /** Поток документов: событие «документ сформирован» из конструктора */
    EVENT_SALES_DOCUMENT_FLOW = 'event-sales-document-flow',
    /**
     * Счёт оплачен или оплата отменена (оплата из 1С): тот же поток
     * документов, отдельный вид задания.
     */
    EVENT_SALES_INVOICE_PAYMENT = 'event-sales-invoice-payment',
    EVENT_SALES_PAYMENT_UNMATCHED = 'event-sales-payment-unmatched',

    /** Движение сделок: прогон портала по кнопке админки (подсчёт или счёт) */
    EVENT_SALES_DEAL_MOVEMENT_RUN = 'event-sales-deal-movement-run',
    /** Движение сделок: проверка записи в ленту на одной сделке (кнопка админки, пишет в портал) */
    EVENT_SALES_DEAL_MOVEMENT_PROBE = 'event-sales-deal-movement-probe',

    /** Итоги периода по менеджерам: подсчёт недели или месяца по кнопке админки */
    EVENT_SALES_PERIOD_DIGEST_RUN = 'event-sales-period-digest-run',
}
