/** Что значат строки таблицы для удаления портала или клиента. */
export interface LinkedTableRule {
    /** Название для человека; у нескольких таблиц одинаковое — строки складываются. */
    title: string;
    /** Исчезнет вместе с записью и удалению не мешает. */
    removable?: true;
    hint?: string;
}

export type LinkedTableRules = Readonly<Record<string, LinkedTableRule>>;

const HAND_MADE = 'Задано вручную, вернуть будет нельзя.';

/** Программа создаёт эти строки сама и так же сама пересоберёт. */
const KPI_STORE: LinkedTableRule = {
    title: 'Загруженные данные отчёта KPI',
    removable: true,
};

/**
 * Поля привязаны к этим строкам без внешнего ключа: после удаления портала
 * они остались бы в базе ничьими.
 */
const PBX_STRUCTURE: LinkedTableRule = {
    title: 'Поля и сущности',
    hint: 'Портал уже настраивали — удалять такой этой кнопкой нельзя.',
};

const APP_INSTALL: LinkedTableRule = {
    title: 'Установка приложения April',
    hint: 'Приложение ставили на этот портал.',
};
const SKAP: LinkedTableRule = { title: 'Данные СКАП' };
const KPI_PLANS: LinkedTableRule = { title: 'Планы KPI' };
const ONEC: LinkedTableRule = { title: 'Данные 1С' };
const DEAL_DOCUMENTS: LinkedTableRule = { title: 'Документы сделок' };
const OFFER_TEMPLATES: LinkedTableRule = { title: 'Шаблоны КП' };
const QUESTIONNAIRES: LinkedTableRule = { title: 'Анкеты' };

/**
 * Таблицы, которые относятся к порталу. Таблицы здесь нет — её строки
 * мешают удалению: новую таблицу сначала описывают, потом разрешают терять.
 */
export const PORTAL_TABLE_RULES: LinkedTableRules = {
    app_cache: { title: 'Кэш приложений', removable: true },
    kpi_day_sync: KPI_STORE,
    kpi_day_values: KPI_STORE,
    kpi_call_facts: KPI_STORE,
    kpi_event_facts: KPI_STORE,
    kpi_task_facts: KPI_STORE,
    kpi_task_sync: KPI_STORE,

    portal_app_settings: {
        title: 'Настройки приложений',
        removable: true,
        hint: HAND_MADE,
    },
    portal_ai_settings: {
        title: 'Настройки AI',
        removable: true,
        hint: HAND_MADE,
    },
    timezones: { title: 'Часовой пояс', removable: true, hint: HAND_MADE },
    vendor_super_users: {
        title: 'Сотрудники April на портале',
        removable: true,
        hint: HAND_MADE,
    },

    portal_users: { title: 'Сотрудники в кабинете' },
    telegram_bindings: { title: 'Привязанные Telegram' },
    portal_invites: { title: 'Использованные коды подключения' },
    marketplace_installs: APP_INSTALL,
    marketplace_install_components: APP_INSTALL,
    bitrix_apps: { title: 'Старые приложения Битрикс24' },
    bitrix_app_events: { title: 'Журнал событий приложения' },

    bitrixlists: PBX_STRUCTURE,
    btx_companies: PBX_STRUCTURE,
    btx_contacts: PBX_STRUCTURE,
    btx_deals: PBX_STRUCTURE,
    btx_leads: PBX_STRUCTURE,
    btx_rpas: PBX_STRUCTURE,
    btx_users: PBX_STRUCTURE,
    bx_rqs: PBX_STRUCTURE,
    callings: PBX_STRUCTURE,
    departaments: PBX_STRUCTURE,
    smarts: PBX_STRUCTURE,

    agents: { title: 'Поставщики' },
    provider_currents: { title: 'Поставщики' },
    portal_contracts: { title: 'Договоры' },
    portal_measure: { title: 'Единицы измерения' },
    portal_products: { title: 'Товары' },
    portal_region: { title: 'Регионы' },
    portal_questionnaires: QUESTIONNAIRES,
    portal_questionnaire_items: QUESTIONNAIRES,

    templates: { title: 'Старые шаблоны документов' },
    offer_template_portal: OFFER_TEMPLATES,
    offer_template_images: OFFER_TEMPLATES,
    user_selected_templates: OFFER_TEMPLATES,
    offer_zakupki_settings: OFFER_TEMPLATES,
    offer_letters: { title: 'Письма КП' },
    contract_templates: { title: 'Шаблоны договоров' },
    supply_report_templates: { title: 'Шаблоны отчётов о поставке' },
    invoice_templates: { title: 'Шаблоны счетов' },

    konstructor_invoices: { title: 'Счета' },
    konstructor_invoice_pay_links: { title: 'Ссылки на оплату' },
    konstructor_public_link: { title: 'Публичные ссылки КП' },
    share_link: { title: 'Ссылки на отчёты' },
    deals: DEAL_DOCUMENTS,
    deal_document_options: DEAL_DOCUMENTS,
    deal_document_favorites: DEAL_DOCUMENTS,
    bx_document_deals: DEAL_DOCUMENTS,

    onec_catalog_items: ONEC,
    onec_mappings: ONEC,
    onec_payment_allocations: ONEC,
    onec_payments: ONEC,
    kpi_plan_days: KPI_PLANS,
    kpi_plan_norms: KPI_PLANS,
    kpi_plan_overrides: KPI_PLANS,
    skap_import_files: SKAP,
    skap_import_items: SKAP,
    skap_import_runs: SKAP,
    skap_sessions: SKAP,
    skap_subscriptions: SKAP,

    ais: { title: 'Записи AI' },
    transcriptions: { title: 'Расшифровки звонков' },
    report_settings: { title: 'Настройки отчётов сотрудников' },
};

/**
 * Строка-заготовка вместо портала: поставщик в ней — образец реквизитов, он
 * исчезнет вместе с ней. Остальное мешает так же, как у настоящего портала.
 */
export const PLACEHOLDER_PORTAL_TABLE_RULES: LinkedTableRules = {
    ...PORTAL_TABLE_RULES,
    agents: {
        title: 'Поставщики',
        removable: true,
        hint: 'Вместе с реквизитами.',
    },
};

/** Учётки людей: смотрим поимённо, а не числом строк. */
export const CLIENT_ACCOUNTS_TABLE = 'users';

/** Таблицы, которые относятся к организации-клиенту. */
export const CLIENT_TABLE_RULES: LinkedTableRules = {
    portals: {
        title: 'Порталы',
        hint: 'Сначала удалите или отвяжите порталы клиента.',
    },
    portal_invites: {
        title: 'Коды подключения',
        removable: true,
        hint: 'Неиспользованные коды перестанут действовать.',
    },
};
