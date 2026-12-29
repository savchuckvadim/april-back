/** Где обращения к Laravel пока остаются и до какого шага. */
export interface LegacyException {
    /** Файл или папка от корня репозитория; папка — со слэшем на конце. */
    path: string;
    reason: string;
}

const PORTAL_MAP = 'карта портала: пока все порталы не на своей карте';
const LARAVEL_KEYS = 'запись вебхука в Laravel: пока его читают старые серверы';
const KONSTRUCTOR = 'конструктор: уберёт его сессия';

/**
 * Список только сокращается: шаг сделан — строка отсюда ушла. План и порядок —
 * docs/legacy-removal.tasks.md в репозитории фронта.
 */
export const LEGACY_EXCEPTIONS: readonly LegacyException[] = [
    { path: 'libs/online/', reason: PORTAL_MAP },
    { path: 'libs/portal-lib/portal/src/', reason: PORTAL_MAP },
    { path: 'libs/pbx/src/', reason: PORTAL_MAP },
    { path: 'apps/admin/src/portal/source-check/', reason: PORTAL_MAP },
    { path: '.env.example', reason: PORTAL_MAP },
    // Скрипты переезда проверяют, что источник карты отвечает с узлов.
    { path: 'infra/ha/migrate/', reason: PORTAL_MAP },
    { path: 'package.json', reason: PORTAL_MAP },
    { path: 'tsconfig.json', reason: PORTAL_MAP },

    { path: 'libs/portal-lib/store/outer/', reason: LARAVEL_KEYS },
    {
        path: 'libs/portal-lib/store/portal-store.module.ts',
        reason: LARAVEL_KEYS,
    },
    { path: 'libs/cabinet/src/admin/webhook-check/', reason: LARAVEL_KEYS },

    { path: 'apps/konstructor/', reason: KONSTRUCTOR },

    {
        path: 'libs/portal-lib/store/app-settings/lib/app-setting-group-docs.ts',
        reason: 'подсказка в админке о прежних привязках виджетов',
    },
];
