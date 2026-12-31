import { EnumPortalAppCode } from '../portal-app-settings.schema';
import { APP_SETTING_GROUP_DOCS } from './app-setting-group-docs';
import { DEAL_MOVEMENT_STATUS_LABELS } from './deal-movement-status-titles.const';
import { PEOPLE_PART_SETTING_CODES } from './people-part-settings.const';

/**
 * Категории настроек для админки: у приложения сотня ключей, без групп
 * в них уже не найти нужное (запрос владельца 13.10.2026).
 *
 * Группа ключа считается ПРАВИЛОМ по коду (префикс или список кодов) —
 * одно место на весь реестр, а не поле в каждой из сотни записей. Новый
 * ключ с известным префиксом попадает в свою группу сам; с незнакомым —
 * в «Прочее», и тест реестра это поймает.
 *
 * Ссылки — разделы карточки портала в админке, с которыми группа связана
 * (поля, стадии, отделы). `{portalId}` подставляет фронт.
 */

export interface PortalAppSettingLink {
    title: string;
    /** Путь админки; `{portalId}` заменяется id портала. */
    href: string;
}

export interface PortalAppSettingGroup {
    title: string;
    description: string;
    links: readonly PortalAppSettingLink[];
    /**
     * Внутренняя документация категории для сотрудников April (markdown):
     * механизм, к чему приведёт включение, что подготовить, риски, где
     * смотреть результат. Не клиентская база знаний — подробнее и
     * технически. Тексты — в `app-setting-group-docs.ts`.
     */
    theory?: string;
    /**
     * Особая пометка категории (запрос владельца 10.11 и 16.11.2026 по
     * движению сделок): админка выделяет секцию и показывает ярлык и
     * пояснение, не раскрывая её. Нет поля — обычная секция.
     */
    highlight?: PortalAppSettingGroupHighlight;
}

/** Пометка заметной категории: короткий ярлык и строка пояснения. */
export interface PortalAppSettingGroupHighlight {
    /** Ярлык рядом с названием: «Новое». */
    label: string;
    /** Одна строка, видная без раскрытия секции. */
    note: string;
}

const link = (title: string, path: string): PortalAppSettingLink => ({
    title,
    href: `/portal/{portalId}${path}`,
});

/** Глобальная страница админки (без портала). */
const globalLink = (title: string, href: string): PortalAppSettingLink => ({
    title,
    href,
});

/** Путеводитель по AI-аналитике: якорь — код раздела. */
const AI_GUIDE_PATH = '/ai-analytics/guide';
const guideLink = (title: string, section: string): PortalAppSettingLink =>
    globalLink(title, `${AI_GUIDE_PATH}#${section}`);

const LINK = {
    dealFields: link('Поля и стадии сделки', '/pbx/deal'),
    companyFields: link('Поля компании', '/pbx/company'),
    leadFields: link('Поля и стадии лида', '/pbx/lead'),
    departments: link('Отделы', '/pbx/departament'),
    callGroup: link('Группа звонков', '/pbx/group'),
    tasks: link('Задачи', '/pbx/task'),
    lists: link('Списки (KPI)', '/pbx/list'),
    questionnaires: link('Анкеты', '/questionnaires'),
    superUsers: link('Суперпользователи', '/vendor-super-users'),
    people: link('Сотрудники', '/people'),
    // --- AI-аналитика ОП ---
    aiSettings: link('Настройки AI портала (конвейер разбора)', '/ai-settings'),
    aiKnowledge: link('База знаний портала', '/ai-settings?tab=knowledge'),
    aiModel: globalLink(
        'AI-аналитика → Модель и обратная связь',
        '/ai-analytics/model',
    ),
    aiAudit: globalLink('AI-аналитика → Аудит данных', '/ai-analytics/audit'),
    aiGuideEnable: guideLink(
        'Путеводитель: включение и рассылки',
        'enable-and-push',
    ),
    aiGuidePeople: guideLink(
        'Путеводитель: сотрудники и цели',
        'people-and-targets',
    ),
    aiGuideModel: guideLink('Путеводитель: модель и данные', 'model-and-data'),
    aiGuideForecast: guideLink('Путеводитель: прогноз отдела', 'forecast'),
    aiGuideLaunch: guideLink(
        'Путеводитель: запуск после выкладки',
        'launch-after-release',
    ),
    aiGuideOwnerReport: guideLink(
        'Путеводитель: отчёт собственнику за период',
        'owner-report',
    ),
} as const;

/** Справочник групп. Порядок ключей = порядок секций в админке. */
export const PORTAL_APP_SETTING_GROUPS = {
    // --- portal ---
    portal_product: {
        title: 'Продукт',
        description: 'Версия продукта на портале.',
        links: [],
    },
    portal_app: {
        title: 'Приложение April на портале',
        description:
            'Локальное приложение Битрикс24: как бэкенд ходит в портал ' +
            '(вебхук или токен приложения), какие части включены, какие ' +
            'виджеты должны стоять и отмечены ли поля и смарт-процессы ' +
            'установленными вручную.',
        links: [],
    },
    portal_map: {
        title: 'Карта портала: поля, стадии и номера в Битрикс24',
        description:
            'Откуда серверы берут соответствие наших кодов номерам полей, ' +
            'стадий и смарт-процессов портала: со старого сервера Laravel ' +
            'или из нашей базы.',
        links: [LINK.dealFields, LINK.companyFields, LINK.leadFields],
    },
    people_parts: {
        title: 'Сотрудники: принадлежность',
        description:
            'Кто из сотрудников портала работает в отделе продаж, в отделе ' +
            'сервиса и в телемаркетинге. Нужно, чтобы в разделе портала ' +
            '«Сотрудники» было видно, кто есть кто. Галочки удобнее ставить ' +
            'там же.',
        links: [LINK.people],
    },
    portal_bitrix_limits: {
        title: 'Лимиты запросов к Битрикс24',
        description:
            'Очередь запросов к порталу: тариф, доля для фоновых задач, ' +
            'сколько ждать и тяжёлый фон по одному запросу. Защищает портал ' +
            'от перегрузки нашими запросами.',
        links: [],
    },
    support_monitor: {
        title: 'Поддержка: оповещения о диалогах линии',
        description:
            'Бот следит за открытой линией портала и оповещает сотрудников ' +
            'и Telegram-чат: новый вопрос, клиент ждёт ответа.',
        links: [],
    },
    // --- sales ---
    sales_visibility: {
        title: 'Видимость структуры',
        description:
            'Кому принудительно видна своя группа, свой отдел или вся структура.',
        links: [LINK.departments, LINK.superUsers],
    },
    // --- kpi-sales ---
    kpi_sales_visibility: {
        title: 'KPI-отчёт: видимость для сотрудников',
        description:
            'Что видят в KPI-отчёте рядовые сотрудники отделов продаж этого ' +
            'портала: только себя, свою группу, свой отдел или всю структуру.',
        links: [LINK.departments],
    },
    kpi_report_view: {
        title: 'KPI-отчёт: вид отчёта',
        description:
            'Какие вкладки и графики KPI-отчёта скрыты на портале и какие ' +
            'бейджи видны в списке «Разборы звонков».',
        links: [],
    },
    kpi_plans: {
        title: 'KPI-отчёт: планы по дням',
        description:
            'Планы сотрудников из норм в базе April: норма на день, неделю, ' +
            'месяц, квартал или год, рабочие дни графика портала, доля дня ' +
            'сотрудника и правки на дату вместо одного числа в поле ' +
            'пользователя Битрикса.',
        links: [LINK.departments],
    },
    kpi_day_store: {
        title: 'KPI-отчёт: хранилище показателей по дням',
        description:
            'Копия записей списка «ОП KPI» в базе April по дням: ночная ' +
            'перечитка последних дней, загрузка истории из админки и сверка ' +
            'отчёта из Битрикса со счётом из хранилища.',
        links: [LINK.lists],
    },
    kpi_sheet: {
        title: 'KPI-отчёт: Google-таблица клиента',
        description:
            'Запись строк «дата × менеджер» на наш лист в Google-таблице ' +
            'клиента: ночью за последние дни из хранилища показателей, по ' +
            'желанию — сегодняшние строки каждый час. Листы клиента не ' +
            'трогаются.',
        links: [LINK.lists, LINK.callGroup],
    },
    kpi_task_store: {
        title: 'KPI-отчёт: задачи группы обзвона в базе April',
        description:
            'Копия задач группы обзвона в базе April — только номера, сроки, ' +
            'даты и статусы, без названий и описаний: просрочки отчёта и ' +
            'задачи дайджеста считаются из неё, а не перебором задач ' +
            'Битрикса при каждом открытии. Загрузка и полная перечитка — ' +
            'ночью, днём — дочитка изменений.',
        links: [LINK.callGroup, LINK.tasks],
    },
    kpi_digest: {
        title: 'KPI-отчёт: дневной дайджест',
        description:
            'Что показывает дневной дайджест KPI-отчёта сверх событий ' +
            'списка: числа по задачам Битрикса группы обзвона рядом с ' +
            '«План CRM», и как часто сервер сам обновляет готовую копию ' +
            'сегодняшнего дайджеста.',
        links: [LINK.callGroup, LINK.tasks],
    },
    kpi_call_view: {
        title: 'KPI-отчёт: вид разбора звонка',
        description:
            'Как показывать разбор на странице звонка и в списке «Разборы ' +
            'звонков»: раскладка, оценки, общий разбор по разделам, ' +
            'чек-листы, кому отдавать рекомендации, число в сводке методики.',
        links: [],
    },
    data_import: {
        title: 'Загрузка данных: импорт базы клиентов',
        description:
            'Насколько бережно загрузка базы клиентов ходит в портал: размер ' +
            'пачки, пауза между пачками, сколько загрузок одновременно и ' +
            'сколько строк принимается в файле.',
        links: [LINK.companyFields],
    },
    ai_analytics_main: {
        title: 'AI-аналитика: включение и рассылки',
        description:
            'Включение AI-аналитики, алерты, утренние разборы, витрины и кому ' +
            'приходят сводки.',
        links: [
            LINK.aiGuideEnable,
            LINK.aiGuideLaunch,
            LINK.aiGuideOwnerReport,
            LINK.aiSettings,
            LINK.aiModel,
            LINK.aiAudit,
        ],
    },
    ai_analytics_people: {
        title: 'AI-аналитика: сотрудники и цели',
        description:
            'Уровни менеджеров, цели, отсутствия, согласия и параметры по ' +
            'сотрудникам.',
        links: [
            LINK.aiGuidePeople,
            LINK.departments,
            LINK.aiSettings,
            LINK.aiAudit,
        ],
    },
    ai_analytics_model: {
        title: 'AI-аналитика: модель и данные',
        description:
            'Параметры модели, определения и журнал событий, оценивание, ' +
            'календарь и гипотезы.',
        links: [
            LINK.aiGuideModel,
            LINK.aiGuideForecast,
            LINK.aiKnowledge,
            LINK.aiModel,
            LINK.aiAudit,
        ],
    },
    // --- event-sales ---
    // Первой и с пометкой: владелец просил выделить блок движения сделок.
    deal_movement: {
        title: 'Движение сделок',
        description:
            'Ночной счёт статусов открытых сделок ОП: ' +
            [
                DEAL_MOVEMENT_STATUS_LABELS.moving,
                DEAL_MOVEMENT_STATUS_LABELS.stuck,
                DEAL_MOVEMENT_STATUS_LABELS.abandoned,
                DEAL_MOVEMENT_STATUS_LABELS.rolled_back,
                DEAL_MOVEMENT_STATUS_LABELS.at_risk,
            ]
                .map(label => label.toLowerCase())
                .join(', ') +
            '. Включается на каждом портале отдельно.',
        links: [LINK.dealFields, LINK.aiSettings],
        highlight: {
            label: 'Новое',
            note:
                'По умолчанию только подсчёт: в сделки ничего не пишется, ' +
                'итог ночи приходит команде April. Запись в ленту сделок ' +
                'включается отдельно. Включайте по порталу.',
        },
    },
    lead_sla: {
        title: 'Заявки: SLA принятия',
        description:
            'Сколько минут у сотрудника на принятие заявки и как часто её ' +
            'передавать дальше.',
        links: [LINK.leadFields],
    },
    lead_distribution: {
        title: 'Заявки: распределение по сотрудникам',
        description:
            'Кому достаются заявки: соответствие отделов, неработающие ' +
            'сотрудники, исключения из круга, отделы, где заявка становится ' +
            'компанией.',
        links: [LINK.departments],
    },
    lead_repeat: {
        title: 'Заявки: повторная заявка',
        description:
            'Присоединять повторную заявку к открытой работе клиента и какие ' +
            'почтовые домены не означают одного клиента.',
        links: [],
    },
    lead_duplicates: {
        title: 'Заявки: проверка дублей',
        description: 'Проверка дублей при назначении заявки.',
        links: [LINK.leadFields],
    },
    lead_rescue: {
        title: 'Заявки: страховка входа',
        description:
            'Крон, который разбирает заявки, застрявшие в «Очереди в ХО».',
        links: [LINK.leadFields],
    },
    lead_to_deal: {
        title: 'Заявка → сделка: что переносить',
        description:
            'Что переносится из заявки в сделку: дела, комментарий, клиент.',
        links: [LINK.dealFields, LINK.leadFields],
    },
    inn_legacy_fields: {
        title: 'ИНН: старые поля портала',
        description:
            'Свои поля портала, где ИНН записан до нашего «ИНН»: выбор ИНН ' +
            'договора показывает их значения вариантами и при одном ИНН ' +
            'подставляет его сам.',
        links: [LINK.dealFields, LINK.companyFields, LINK.leadFields],
    },
    calls_features: {
        title: 'Экран «Звонки»: возможности',
        description:
            'Что включено в приложении «Звонки»: недозвон, ТМЦ, записи, ' +
            'транскрибация, AI, анкеты, подсказки, кнопки.',
        links: [LINK.questionnaires],
    },
    calls_event_signs: {
        title: 'Признаки событий и тип клиента',
        description:
            'Признаки, которые менеджер отмечает в отчёте («Юрфорум» и ' +
            'другие), источники продажи (признаки с типом «sale») и ' +
            'обязательные тип клиента и источник: уходят в записи KPI и ' +
            '«ОП История» для подколонок отчёта, источники — ещё и в сделку.',
        links: [LINK.lists, LINK.companyFields],
    },
    calls_checklists: {
        title: 'Чек-листы и вопросы',
        description:
            'Чек-листы стадий и вопросы при отчёте, чек-лист в задаче обзвона.',
        links: [LINK.questionnaires, LINK.dealFields],
    },
    calls_tasks: {
        title: 'Задачи обзвона и даты событий',
        description:
            'Группа задач обзвона, постановщик и как считаются даты ' +
            'следующего события.',
        links: [LINK.callGroup, LINK.tasks],
    },
    call_analysis: {
        title: 'Разборы звонков',
        description:
            'Как записи звонков переводятся в текст для AI-разбора: длинные ' +
            'звонки — кусками через бесплатные сервисы, платный Яндекс — ' +
            'только для куска, который не распознал никто.',
        links: [LINK.aiSettings],
    },
    reject_revive: {
        title: 'Реанимация отказников',
        description:
            'Через сколько дней и кому снова ставить холодный обзвон по ' +
            'отказникам.',
        links: [LINK.dealFields],
    },
    lead_closing: {
        title: 'Закрытие лидов по итогу работы',
        description:
            'Лид, ставший работой, закрывается отчётом «Звонков»: ' +
            '«Сконвертирован», «Некачественный лид» или «Не состоялась» по ' +
            'итогу сделки; закрытые лиды скрываются в поиске дублей.',
        links: [LINK.leadFields, LINK.dealFields],
    },
    report_takeover: {
        title: 'Перехват клиента отчётом',
        description:
            'Кто забирает клиента, когда по нему отчитывается другой ' +
            'сотрудник: боты обзвона и режим «вся работа — отчитавшемуся», ' +
            'подтверждение, оповещение, защита поздних стадий.',
        links: [LINK.dealFields],
    },
    base_deal: {
        title: 'Основная сделка: название',
        description:
            'Как называется новая сделка «ОП Основная», которую создают ' +
            'отчёт «Звонков», переход заявки в работу и запуск холодного ' +
            'обзвона: по клиенту или названием Битрикса.',
        links: [LINK.dealFields],
    },
    xo_start: {
        title: 'Запуск холодного обзвона',
        description:
            'Какими создаются сделки при запуске холодного обзвона: как ' +
            'назвать новую основную сделку, переходят ли компания и ' +
            'контакты к ответственному обзвона, и что делать, когда клиент ' +
            'уже в работе у сотрудника (забрать, обойти или поставить ' +
            'задачу ему).',
        links: [LINK.dealFields],
    },
    pozvon: {
        title: 'Прозвон роботом',
        description:
            'Обзвон роботом автодозвона (gsr, «Бот Манго»): в какую стадию ' +
            'вести сделку, чтобы робот начал звонить, через какую стадию ' +
            'перезапускать его, каких клиентов не трогать и включена ли ' +
            'подстраховка недошедших запусков.',
        links: [LINK.dealFields],
    },
    xo_rescue: {
        title: 'Подстраховка ХО',
        description:
            'Досылка холодных обзвонов, которые не дошли. Работает по полям-' +
            'меткам «взято в очередь» и «хук отправлен» на компании и сделке: ' +
            'БП ставит первую ({=System:Now}) перед вебхуком. Без полей и ' +
            'метки подстраховке не по чему досылать.',
        links: [LINK.companyFields, LINK.dealFields],
    },
    cold_tmc_rescue: {
        title: 'Подстраховка обзвона ТМЦ',
        description:
            'Ставит ещё раз холодные обзвоны ТМЦ, которые не дошли до Апреля ' +
            'или сорвались. Работает по полям «ОП ТМЦ ХО: …» на компании и ' +
            'сделке: их заполняет бизнес-процесс перед вебхуком.',
        links: [LINK.companyFields, LINK.dealFields],
    },
    // --- konstructor ---
    konstructor_features: {
        title: 'Конструктор КП: возможности',
        description:
            'Что включено в конструкторе документов портала: блок ' +
            '«3 КП для торгов».',
        links: [],
    },
    konstructor_alerts: {
        title: 'Предупреждения о составе комплекта',
        description:
            'Насколько строго конструктор показывает ошибки наполнения и ' +
            'Legal Tech: жёлтым, красным или с запретом идти дальше. ' +
            'Отдельно для отдела продаж и отдела сервиса.',
        links: [],
    },
    onec_invoices: {
        title: 'Счета: журнал, вкладка и оплаты из 1С',
        description:
            'Журнал выданных счетов конструктора, вкладка «Счета» и приём ' +
            'оплат из 1С бухгалтера: оплата находит сделку и комплект по ' +
            'номеру счёта.',
        links: [],
    },
    requisites_lookup: {
        title: 'Реквизиты клиента по ИНН и БИК (DaData)',
        description:
            'Автозаполнение формы реквизитов клиента в конструкторе: ' +
            'организация или ИП по ИНН и банк по БИК из открытых реестров.',
        links: [],
    },
    invoice_pay_link: {
        title: 'Ссылка на оплату счёта (СБП, физлица)',
        description:
            'Кнопка «Ссылка на оплату» во вкладке «Счета» конструктора: ' +
            'постоянная ссылка СБП для счетов физических лиц.',
        links: [],
    },
    supply_report: {
        title: 'Отчёт о поставке: поля',
        description:
            'Какие поля видит менеджер на экране «Отчёт о поставке», какие ' +
            'из них обязательные и можно ли сформировать отчёт с пустыми.',
        links: [LINK.dealFields],
    },
    supply_handover: {
        title: 'Поставка: передача в отдел сервиса',
        description:
            'Как клиент переходит из отдела продаж в отдел сервиса: через ' +
            'заявку RPA «Поставка» или сразу из конструктора, окном с рег. ' +
            'листом, id комплектов в АРМ и менеджером ОС.',
        links: [LINK.dealFields],
    },
    init_deal_rescue: {
        title: 'Поставка: подстраховка сервисной сделки',
        description:
            'Крон, который перезапускает создание сервисной сделки по ' +
            'закрытой заявке RPA «Поставка», если вызов робота не дошёл или ' +
            'джоба упала. Работает по полям заявки «Отправлена в очередь», ' +
            '«Сервисная сделка», «Сделка заведена».',
        links: [],
    },
    tmc_approval_rescue: {
        title: 'ТМЦ: подстраховка согласования заявок',
        description:
            'Крон, который планирует презентацию по утверждённой заявке РПА, ' +
            'если робот бизнес-процесса не дозвонился до приложения.',
        links: [LINK.dealFields],
    },
    tmc_request_watch: {
        title: 'ТМЦ: присмотр за заявками',
        description:
            'Крон, который обрабатывает отклонённые заявки на презентацию, ' +
            'напоминает о ждущих и догоняет сделки ТМЦ, отставшие от ' +
            'презентации.',
        links: [LINK.dealFields],
    },
    deal_audit: {
        title: 'Аудит сделок',
        description:
            'Ночной разбор открытых сделок ОП: признаки «забыта», ' +
            '«застряла», «забыли закрыть» и сводки сотрудникам и РОПам.',
        links: [LINK.dealFields, LINK.departments],
    },
    duplicate_report: {
        title: 'Отчёт по дублям сделок',
        description:
            'Еженедельная задача руководителю с таблицей дублей: когда и кому.',
        links: [LINK.departments, LINK.dealFields],
    },
    period_digest: {
        title: 'Отчёты РОПу: итоги периода по менеджерам',
        description:
            'Итоги недели и месяца по каждому менеджеру с рекомендациями и ' +
            'целями — задачей руководителю: когда, кому, с какого объёма ' +
            'звонков давать рекомендации и что считать заметным изменением.',
        links: [LINK.departments, LINK.aiSettings],
    },
    // --- skap ---
    skap_import: {
        title: 'Импорт СКАП',
        description:
            'Импорт статистики СКАП с Диска: расписание, лимиты, кому писать.',
        links: [LINK.lists],
    },
    // --- event-service ---
    service_signals: {
        title: 'Сервисные сигналы',
        description:
            'Сервер сам находит новые задачи «Сервисный сигнал», связывает их ' +
            'с контактом и сервисной сделкой и ведёт строку «Создан» в ' +
            '«ОРК История». Включается на каждом портале отдельно, начинать — ' +
            'с режима «только посчитать».',
        links: [LINK.tasks, LINK.callGroup, LINK.lists, LINK.dealFields],
    },
    service_deal_schedules: {
        title: 'Сервисные сделки по расписанию',
        description:
            'Перенос сервисных сделок по стадиям, пятничная проверка ' +
            'заполнения и пересчёт актов по четвергам: на каких порталах ' +
            'работают и кому приходит сводка.',
        links: [LINK.dealFields],
    },
    // --- общее ---
    other: {
        title: 'Прочее',
        description: 'Настройки без категории.',
        links: [],
    },
} as const satisfies Record<string, PortalAppSettingGroup>;

export type PortalAppSettingGroupCode = keyof typeof PORTAL_APP_SETTING_GROUPS;

/** Правило: группа по списку кодов и/или префиксам. Первое совпавшее решает. */
interface GroupRule {
    group: PortalAppSettingGroupCode;
    codes?: readonly string[];
    prefixes?: readonly string[];
}

const AI_PEOPLE_CODES = [
    'ai_analytics_style_opt_out',
    'ai_analytics_pool_opt_in',
    'ai_analytics_pool_consent_at',
    'ai_analytics_levels',
    'ai_analytics_targets',
    'ai_analytics_absences',
    'ai_analytics_manager_params',
    'ai_analytics_roster_confirmed_at',
] as const;
const AI_MODEL_CODES = [
    'ai_analytics_model_params',
    'ai_analytics_definitions',
    'ai_analytics_events',
    'ai_analytics_scoring',
    'ai_analytics_hypothesis',
    'ai_analytics_calendar',
] as const;

const GROUP_RULES: Record<EnumPortalAppCode, readonly GroupRule[]> = {
    [EnumPortalAppCode.portal]: [
        { group: 'portal_product', codes: ['product_version'] },
        // Раньше правила по префиксу bitrix_: режим авторизации — про
        // приложение, а не про лимиты.
        {
            group: 'portal_app',
            codes: [
                'bitrix_auth_mode',
                'enabled_parts',
                'app_widgets',
                'entities_installed_manually',
            ],
        },
        { group: 'portal_map', codes: ['portal_source'] },
        {
            group: 'people_parts',
            codes: Object.values(PEOPLE_PART_SETTING_CODES),
        },
        { group: 'portal_bitrix_limits', prefixes: ['bitrix_'] },
        { group: 'support_monitor', prefixes: ['support_monitor_'] },
    ],
    [EnumPortalAppCode.sales]: [
        { group: 'sales_visibility', prefixes: ['visibility_'] },
    ],
    [EnumPortalAppCode.kpiSales]: [
        { group: 'kpi_sales_visibility', prefixes: ['visibility_'] },
        { group: 'kpi_report_view', prefixes: ['report_view_'] },
        { group: 'kpi_plans', prefixes: ['report_plans_'] },
        { group: 'kpi_day_store', prefixes: ['report_day_store_'] },
        { group: 'kpi_sheet', prefixes: ['report_sheet_'] },
        { group: 'kpi_task_store', prefixes: ['report_task_store_'] },
        { group: 'kpi_digest', prefixes: ['digest_'] },
        { group: 'kpi_call_view', prefixes: ['call_view_'] },
        { group: 'data_import', prefixes: ['data_import_'] },
        { group: 'ai_analytics_people', codes: AI_PEOPLE_CODES },
        { group: 'ai_analytics_model', codes: AI_MODEL_CODES },
        { group: 'ai_analytics_main', prefixes: ['ai_analytics_'] },
    ],
    [EnumPortalAppCode.eventSales]: [
        // Подстраховка ХО: порог досылки исторически назван reject_revive_*.
        {
            group: 'xo_rescue',
            codes: ['reject_revive_resend_after_minutes'],
            prefixes: ['xo_rescue_'],
        },
        { group: 'cold_tmc_rescue', prefixes: ['cold_tmc_rescue_'] },
        { group: 'lead_closing', prefixes: ['lead_closing_'] },
        // Боты обзвона — тоже про перехват; код ключа остался прежним.
        {
            group: 'report_takeover',
            prefixes: ['report_takeover_', 'xo_start_bot_'],
        },
        { group: 'base_deal', prefixes: ['base_deal_'] },
        // Раньше общего xo_start_: первое совпавшее правило решает.
        { group: 'pozvon', prefixes: ['xo_start_pozvon_'] },
        { group: 'xo_start', prefixes: ['xo_start_'] },
        { group: 'tmc_approval_rescue', prefixes: ['tmc_approval_rescue_'] },
        { group: 'tmc_request_watch', prefixes: ['tmc_request_watch_'] },
        { group: 'lead_sla', prefixes: ['lead_intake_sla_'] },
        { group: 'lead_rescue', prefixes: ['lead_intake_rescue_'] },
        { group: 'lead_repeat', prefixes: ['lead_intake_repeat_'] },
        {
            group: 'lead_duplicates',
            prefixes: ['lead_intake_duplicate_check_'],
        },
        {
            group: 'lead_distribution',
            codes: [
                'lead_intake_department_aliases',
                'lead_intake_inactive_department_ids',
                'lead_intake_round_robin_excluded_user_ids',
                'lead_client_company_department_ids',
            ],
        },
        { group: 'lead_to_deal', prefixes: ['lead_work_'] },
        { group: 'inn_legacy_fields', prefixes: ['inn_legacy_fields_'] },
        {
            group: 'calls_checklists',
            codes: ['task_checklist_enabled', 'refine_stage_on_plan_enabled'],
            prefixes: ['checklist_'],
        },
        {
            group: 'calls_tasks',
            codes: [
                'task_group_id',
                'boss_id',
                'calculated_next_event_enabled',
                'final_fields_reset_enabled',
            ],
        },
        {
            group: 'calls_event_signs',
            codes: [
                'event_tags',
                'require_client_type',
                'require_sale_source',
                'kpi_history_signs_enabled',
                'taken_to_work_pause_days',
            ],
        },
        {
            group: 'calls_features',
            codes: [
                'questionnaires_disabled_event_types',
                'konstructor_slider_enabled',
                'action_prompts_enabled',
                'relation_strips_enabled',
                // Отметки лидов при продаже/отказе и блок «Связать с заявками».
                'require_lead_marks_requests',
                'require_lead_marks_leads',
                'lead_links_requests_only',
            ],
            // post_fail_* — спутники «Пост-отказной даты» (with_post_fail).
            prefixes: ['with_', 'post_fail_'],
        },
        { group: 'call_analysis', prefixes: ['call_transcription_'] },
        { group: 'reject_revive', prefixes: ['reject_revive_'] },
        { group: 'deal_audit', prefixes: ['deal_audit_'] },
        { group: 'deal_movement', prefixes: ['deal_movement_'] },
        { group: 'duplicate_report', prefixes: ['duplicate_report_'] },
        { group: 'period_digest', prefixes: ['period_digest_'] },
    ],
    [EnumPortalAppCode.konstructor]: [
        { group: 'konstructor_features', codes: ['zakupki_enabled'] },
        { group: 'konstructor_alerts', prefixes: ['alert_level_'] },
        { group: 'supply_report', prefixes: ['supply_report_'] },
        { group: 'supply_handover', prefixes: ['supply_light_handover_'] },
        { group: 'init_deal_rescue', prefixes: ['init_deal_rescue_'] },
        { group: 'requisites_lookup', prefixes: ['requisites_lookup_'] },
        { group: 'invoice_pay_link', prefixes: ['invoice_pay_link_'] },
        {
            group: 'onec_invoices',
            codes: ['konstructor_invoices_enabled'],
            prefixes: ['onec_invoices_'],
        },
    ],
    [EnumPortalAppCode.skap]: [{ group: 'skap_import', prefixes: [''] }],
    [EnumPortalAppCode.eventService]: [
        { group: 'service_signals', prefixes: ['signals_'] },
        {
            group: 'service_deal_schedules',
            prefixes: ['deal_stages_', 'deal_check_', 'acts_refresh_'],
        },
    ],
};

/** Группа ключа: первое совпавшее правило приложения, иначе «Прочее». */
export function resolveAppSettingGroup(
    appCode: EnumPortalAppCode,
    settingCode: string,
): PortalAppSettingGroupCode {
    const rule = GROUP_RULES[appCode].find(
        item =>
            item.codes?.includes(settingCode) ||
            item.prefixes?.some(prefix => settingCode.startsWith(prefix)),
    );
    return rule ? rule.group : 'other';
}

/**
 * Группы, в которые реально попали ключи приложения, — в порядке
 * справочника (так их и рисует админка), с внутренней документацией.
 */
export function listAppSettingGroups(
    used: ReadonlySet<PortalAppSettingGroupCode>,
): Array<{ code: PortalAppSettingGroupCode } & PortalAppSettingGroup> {
    return (
        Object.keys(PORTAL_APP_SETTING_GROUPS) as PortalAppSettingGroupCode[]
    )
        .filter(code => used.has(code))
        .map(code => {
            const theory = APP_SETTING_GROUP_DOCS[code];
            return {
                code,
                ...PORTAL_APP_SETTING_GROUPS[code],
                ...(theory ? { theory } : {}),
            };
        });
}
