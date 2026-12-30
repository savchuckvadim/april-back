/** Где обращения к Laravel пока остаются и до какого шага. */
export interface LegacyException {
    /** Файл или папка от корня репозитория; папка — со слэшем на конце. */
    path: string;
    reason: string;
}

const PORTAL_MAP = 'карта портала: пока все порталы не на своей карте';
const LARAVEL_KEYS = 'запись вебхука в Laravel: пока его читают старые серверы';
const SAMPLE_LINKS = 'адреса-образцы в тестах конструктора, запросов нет';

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

    // Конструктор — по файлам: новое обращение в нём тест должен заметить.
    {
        path: 'apps/konstructor/src/offer-word/services/bitrix/__tests__/bitrix-document-save-flow.service.spec.ts',
        reason: SAMPLE_LINKS,
    },
    {
        path: 'apps/konstructor/src/offer-word/services/bitrix/__tests__/offer-bx-timeline.service.spec.ts',
        reason: SAMPLE_LINKS,
    },
    {
        path: 'apps/konstructor/src/supply/init-supply/__tests__/init-supply-file.service.spec.ts',
        reason: SAMPLE_LINKS,
    },
    {
        path: 'apps/konstructor/src/modules/bitrix-helper/controllers/bitrix-helper.controller.ts',
        reason: 'описание ручки называет адрес, который она заменила',
    },

    {
        path: 'libs/portal-lib/store/app-settings/lib/app-setting-group-docs.ts',
        reason: 'подсказка в админке о прежних привязках виджетов',
    },
];
