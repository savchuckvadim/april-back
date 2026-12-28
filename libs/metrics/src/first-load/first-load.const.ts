import { LABEL_OTHER } from '../labels/bounded-label';

/**
 * Контракт замера «от открытия до первых цифр» — та же раскладка, что в
 * пакете фронта `packages/app-metrics` (first-load.contract.ts). Новое
 * значение сначала появляется здесь: незнакомое бэк запишет как `other`.
 */

/** Путь ручки (без глобального префикса). Не под `/metrics`: тот закрыт снаружи. */
export const FIRST_LOAD_ROUTE = 'telemetry/first-load';

/** Приложение фронта. Метка называется `front`: `app` занята именем бэка. */
export const FIRST_LOAD_FRONT = {
    kpiSales: 'kpi-sales',
    konstructor: 'konstructor',
} as const;

/** Экраны приложений: вкладка отчёта KPI или экран входа конструктора. */
export const FIRST_LOAD_PAGES = {
    [FIRST_LOAD_FRONT.kpiSales]: [
        'all',
        'events',
        'callings',
        'merged',
        'digest',
        'finance',
        'ai',
    ],
    [FIRST_LOAD_FRONT.konstructor]: [
        'start',
        'variants',
        'document',
        'catalog-failed',
    ],
} as const;

/** Стадии загрузки: момент, когда стадия пройдена. */
export const FIRST_LOAD_STAGES = [
    'document',
    // Файлы приложения загружены и начали выполняться (28.12.2026): до неё
    // виновата сеть или браузер, после — ответ страницы Битрикса.
    'scripts-loaded',
    'bitrix-started',
    'session-ready',
    'app-data',
    'departments',
    'filter',
    'first-request',
    'events-shown',
    'calls-shown',
    'digest-shown',
    'numbers-shown',
    'catalog-ready',
    'snapshot-ready',
    'entry-shown',
] as const;

/** Чем кончилось открытие: цифры показаны, ошибка, ушли не дождавшись. */
export const FIRST_LOAD_RESULT = {
    shown: 'shown',
    error: 'error',
    abandoned: 'abandoned',
} as const;

/** «Нет»: цифр не было, способ и источник не определены. */
export const FIRST_LOAD_NONE = 'none';

/** Как пришли цифры: сразу ответом, по сокету, опросом очереди. */
export const FIRST_LOAD_DELIVERIES = [
    'ready',
    'ws',
    'poll',
    FIRST_LOAD_NONE,
] as const;

/** Откуда цифры: ответ сервера или снимок прошлого раза из браузера. */
export const FIRST_LOAD_SOURCES = [
    'server',
    'snapshot',
    FIRST_LOAD_NONE,
] as const;

/**
 * Была ли вкладка в фоне хоть миг, пока приложение грузилось: браузер такую
 * вкладку придерживает, и её секунды — не ожидание человека. none — старый
 * фронт этого не присылал.
 */
export const FIRST_LOAD_TABS = ['visible', 'hidden', FIRST_LOAD_NONE] as const;

const withOther = (values: readonly string[]): string[] => [
    ...values,
    LABEL_OTHER,
];

/** Допустимые значения полей (в описании ручки и в проверке DTO). */
export const FIRST_LOAD_VALUES = {
    front: withOther(Object.values(FIRST_LOAD_FRONT)),
    page: withOther(Object.values(FIRST_LOAD_PAGES).flat()),
    result: withOther(Object.values(FIRST_LOAD_RESULT)),
    delivery: withOther(FIRST_LOAD_DELIVERIES),
    source: withOther(FIRST_LOAD_SOURCES),
    stage: withOther(FIRST_LOAD_STAGES),
    tab: withOther(FIRST_LOAD_TABS),
};

/** Больше 10 минут — не загрузка, а забытая вкладка: прижимаем к потолку. */
export const FIRST_LOAD_SECONDS_MAX = 600;
/** Стадий в одном замере; лишние отбрасываются. */
export const FIRST_LOAD_STAGES_MAX = 20;
/** Размер тела text/plain (sendBeacon): честный замер — около 1 КБ. */
export const FIRST_LOAD_TEXT_LIMIT = '16kb';

/** Границы — вокруг целей плана: 5 с и 25–30 с; дольше двух минут — беда. */
export const FIRST_LOAD_BUCKETS = [2, 5, 10, 20, 30, 60, 120];

/**
 * Сочетаний «портал × экран» в гистограмме первых цифр на одно приложение:
 * 13 порталов со всеми семью вкладками отчёта. Не влезло — портал `other`.
 */
export const FIRST_LOAD_COMBINATIONS_MAX = 95;

/** Замеров в минуту с одного портала: утром приложение открывают все разом. */
export const FIRST_LOAD_PORTAL_PER_MINUTE = 120;
/** Замеров в минуту с одного адреса без сессии портала. */
export const FIRST_LOAD_ADDRESS_PER_MINUTE = 30;
/** Разных порталов и адресов в минуту — потолок памяти ограничителя. */
export const FIRST_LOAD_RATE_KEYS_MAX = 500;

export const FIRST_LOAD_METRIC = {
    seconds: 'front_first_load_seconds',
    stageSeconds: 'front_first_load_stage_seconds',
    total: 'front_first_load_total',
    rejected: 'front_first_load_rejected_total',
} as const;

/** Почему замер не записан. */
export const FIRST_LOAD_REJECT = {
    rateLimit: 'rate_limit',
    unreadable: 'unreadable',
} as const;
