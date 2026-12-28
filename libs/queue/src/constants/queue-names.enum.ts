export enum QueueNames {
    ACTIVITY = 'activity',
    EVENT = 'event',
    DOCUMENT = 'document',
    TELEGRAM = 'telegram',
    MAIL = 'mail',
    SILENT = 'silent', // новая универсальная
    EVENT_SILENT = 'event-silent', // новая универсальная
    SALES_KPI_REPORT = 'sales-kpi-report',
    ORK_KPI_REPORT = 'ork-kpi-report',
    PING = 'ping',
    TRANSCRIBE_AUDIO = 'transcribe-audio',
    // добавишь по мере надобности

    //event sales
    /**
     * Холодный старт v1 после окна тишины: обработка окон строго по одному
     * (один обработчик, concurrency 1), не в общем воркере event-silent.
     */
    EVENT_SALES_COLD_CALL = 'event-sales-cold-call',
    /**
     * Холодный старт v2 после окна тишины — своя очередь, строго по одному.
     * Два окна по одному клиенту не должны читать связи до записи друг
     * друга (gsr 07.10.2026: двойной запуск ХО дал 29 компаниям по две пары
     * работ). Отдельно от v1: у Bull параллельность именованных
     * обработчиков одной очереди складывается.
     */
    EVENT_SALES_COLD_CALL_V2 = 'event-sales-cold-call-v2',
    /** Отчёт менеджера из приложения «Звонки»: batch Битрикса уходит в воркер */
    EVENT_SALES_FLOW = 'event-sales-flow',
    /**
     * Сайд-flow ЗПР-смарта: основной event-report отвечает «предварительно
     * готово», а элемент «Звонки По решению» доезжает отдельной очередью —
     * дополнительные flow не удлиняют основной (решение владельца, 2508).
     */
    EVENT_SALES_ZPR_FLOW = 'event-sales-zpr-flow',
    /**
     * Сайд-flow смарта «Презентации»: зеркало сделок «ОП Презентации».
     * Та же схема, что у ЗПР — основной event-report только ставит джоб,
     * элемент смарта доезжает отдельной очередью и не удлиняет отчёт.
     */
    EVENT_SALES_PRESENTATION_FLOW = 'event-sales-presentation-flow',
    /**
     * Операции sales-хуков (лид в работу, merge, передача, буфер отказников):
     * единая очередь исполнения для обоих путей — робот (после окна тишины
     * event-silent) и кнопка фрейма. Джобы различаются JobNames.SALES_HOOK_*.
     */
    EVENT_SALES_HOOK_OPS = 'event-sales-hook-ops',
    /**
     * Ручной прогон аудита сделок из админки («Сформировать и отправить»):
     * админка ставит джоб, воркер — ТОЛЬКО в event-sales (там крон, лок и
     * отчёт в Telegram). Своя очередь: чужой воркер на общей очереди
     * уронил бы джоб с «Missing process handler».
     */
    EVENT_SALES_DEAL_AUDIT_RUN = 'event-sales-deal-audit-run',
    /**
     * Поток документов конструктора (КП, счёт, договор, поставка):
     * конструктор ставит событие, воркер — ТОЛЬКО в event-sales (там
     * правила стадий и списки KPI). Своя очередь: чужой воркер на общей
     * очереди уронил бы джоб с «Missing process handler».
     */
    EVENT_SALES_DOCUMENT_FLOW = 'event-sales-document-flow',
    /**
     * Движение сделок (этап 7.3): «Посчитать» и внеочередной счёт из
     * админки. Воркер — ТОЛЬКО в event-sales (там крон, замок портала и
     * отчёт в Telegram); своя очередь по той же причине, что у аудита.
     */
    EVENT_SALES_DEAL_MOVEMENT_RUN = 'event-sales-deal-movement-run',
    /**
     * Итоги периода по менеджерам (этап 7.4): подсчёт недели или месяца из
     * админки. Воркер — ТОЛЬКО в event-sales (там структура, звонки, замок
     * портала и Telegram); своя очередь по той же причине, что у аудита.
     */
    EVENT_SALES_PERIOD_DIGEST_RUN = 'event-sales-period-digest-run',
    /**
     * «Дослать KPI» по журналу отчёта «Звонков» из админки: строки «ОП KPI»
     * и «ОП История» по сохранённому отчёту. Админка ставит джоб, воркер —
     * ТОЛЬКО в event-sales (там сборщик строк отчёта); своя очередь по той
     * же причине, что у аудита.
     */
    EVENT_SALES_REPORT_KPI_RESEND = 'event-sales-report-kpi-resend',
    //event service
    SERVICE_DEALS_SCHEDULE = 'service-deals-schedule',
    SERVICE_DEALS = 'service-deals',
    SERVICE_DEALS_ORDER = 'service-deals-order',
    SERVICE_GENERATE_ACTS = 'service-generate-acts',
    SERVICE_CALL_EVENT = 'service-call-event',
    /**
     * Задачи ОРК по поставке: konstructor доводит поставку до сервисной
     * сделки и ставит джобу, воркер — в event-service. Отдельная очередь,
     * а не SERVICE_DEALS: у той потребитель в konstructor, и джобы делились
     * бы между двумя воркерами.
     */
    SERVICE_ORK_TASKS = 'service-ork-tasks',
    /**
     * Оплаты из 1С бухгалтера: ручка `POST onec/payments` конструктора
     * принимает платёж и сразу отвечает номером операции, а поиск счёта и
     * отметку оплаты делает воркер конструктора.
     */
    ONEC_PAYMENTS = 'onec-payments',

    /** Offer Word: PDF в Redis, файлы на диске не храним */
    OFFER_WORD_EPHEMERAL_PDF = 'offer-word-ephemeral-pdf',
    ZAKUPKI_OFFER = 'zakupki-offer',
    /**
     * Конструктор: у каждого процесса своя очередь.
     *
     * Раньше три вида задач (запись сделки, КП, КП v2) жили в одной очереди
     * 'konstructor'. Её слушали два контейнера: app-konstructor и app-admin
     * (admin поднимает обработчики КП через OfferWordModule, а обработчика
     * записи сделки у него нет). Bull берёт следующее задание без оглядки на
     * имя, поэтому задание konstructor-deal-send, доставшееся admin, падало с
     * «Missing process handler» и терялось без повторов (gsr 11.11.2026: из
     * трёх сохранений сделки 217301 записалось одно; CLIENT LIST в Redis
     * показал на bull:konstructor воркеры обоих контейнеров).
     */
    KONSTRUCTOR_DEAL_SEND = 'konstructor-deal-send',
    KONSTRUCTOR_OFFER_GENERATE = 'konstructor-offer-generate',
    KONSTRUCTOR_OFFER_GENERATE_MULTI = 'konstructor-offer-generate-multi',
    /**
     * @deprecated Старая общая очередь. Ставить в неё нельзя (диспетчер её не
     * знает) — её только дочитывает LegacyKonstructorQueueProcessor:
     * задания, оставшиеся на момент выкатки разделения, перекладываются в
     * новые очереди. Удалить вместе с дренажом, когда в bull:konstructor
     * пусто (wait/active/delayed).
     */
    KONSTRUCTOR_LEGACY = 'konstructor',
    CALL_ANALYSIS = 'call-analysis',

    /** AI-отчётность по звонкам: cron-сканер → транскрибация → анализ → смарт/БД (воркер в event-sales) */
    CALL_REPORT = 'call-report',

    /** Provisioning pbx-сущностей маркетплейс-продуктов (воркер в pbx-install) */
    MARKETPLACE_PROVISION = 'marketplace-provision',

    /** Импорт статистики СКАП с Диска в смарт (воркер в event-service) */
    SKAP_IMPORT = 'skap-import',

    /** Сервисные сигналы: запуск по порталу раз в 10 минут (воркер в event-service) */
    SERVICE_SIGNALS = 'service-signals',

    /**
     * Сценарии админки AI-аналитики: «обновить всё по порядку» — тик раз в
     * минуту двигает шаги (воркер ТОЛЬКО в apps/admin: общий
     * SALES_KPI_REPORT админке слушать нельзя — Bull уронит чужие джобы).
     */
    AI_ANALYTICS_ADMIN = 'ai-analytics-admin',

    /**
     * «Загрузка данных» kpi-sales (импорт базы клиентов): проверка дублей и
     * запись идут десятки минут — своя очередь, чтобы не занимать воркеры
     * отчётов SALES_KPI_REPORT. Воркер — ТОЛЬКО в kpi-report-sales.
     */
    KPI_DATA_IMPORT = 'kpi-data-import',

    /**
     * Хранилище показателей KPI по дням (libs/kpi-day-store): загрузка дней,
     * история цепочкой месяцев, ночная задача, сверка отчёта — своя очередь,
     * чтобы не занимать воркеры отчётов SALES_KPI_REPORT; одна задача за раз
     * на инстанс. Ставят kpi-report-sales и admin, воркер — ТОЛЬКО в
     * kpi-report-sales.
     */
    KPI_DAY_STORE = 'kpi-day-store',

    /**
     * Хранилище задач группы обзвона (libs/kpi-task-store): полная
     * перечитка, ночная перечитка открытых и дочитка изменений — своя
     * очередь, чтобы не занимать воркеры отчётов SALES_KPI_REPORT и не
     * стоять за загрузками хранилища дней; одна задача за раз на инстанс.
     * Ставят kpi-report-sales и admin, воркер — ТОЛЬКО в kpi-report-sales.
     */
    KPI_TASK_STORE = 'kpi-task-store',

    /**
     * Запись KPI в Google-таблицы клиентов (@lib/kpi-sheet): ночная запись
     * последних дней, сегодняшние строки раз в час, «Записать сейчас» из
     * админки и снимок «Просрочено на конец дня» в 23:50 — своя очередь,
     * одна задача за раз на инстанс (к Google и Битриксу — по одному).
     * Ставят kpi-report-sales и admin, воркер — ТОЛЬКО в kpi-report-sales.
     */
    KPI_GOOGLE_SHEET = 'kpi-google-sheet',
}
