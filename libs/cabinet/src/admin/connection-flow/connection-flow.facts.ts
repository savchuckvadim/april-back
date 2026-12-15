import type { BitrixAuthMode } from '@lib/pbx';

/**
 * Факты о портале, из которых строятся шаги мастера подключения. Собирает
 * их {@link ConnectionFlowFactsReader}; шаги — чистые функции от фактов.
 */
export interface ConnectionFlowFacts {
    webhook: {
        /** Ключ `nestKey` задан. */
        set: boolean;
        /** И похож на путь входящего вебхука (`rest/<id>/<код>`). */
        looksLikeWebhook: boolean;
    };
    appKeys: {
        set: boolean;
        updatedAt: Date | null;
    };
    install: {
        /** Действующая установка (не удалена). */
        active: boolean;
        installedAt: Date | null;
        /** Приложение было установлено и удалено. */
        uninstalledAt: Date | null;
        /** Последнее обновление токена приложения; null — ещё не было. */
        lastRefresh: { at: Date | null; ok: boolean } | null;
    };
    organization: {
        /** Название организации-клиента; null — портал не привязан. */
        name: string | null;
        /** Владелец кабинета портала; null — не назначен. */
        ownerName: string | null;
    };
    widgets: {
        /** Сколько виджетов выбрано в настройке портала `app_widgets`. */
        selected: number;
        /** Пары «место:виджет», которые должны стоять (действующий каталог). */
        expected: string[];
        /** Пары, которые синхронизация поставила (компоненты installed). */
        installed: string[];
    };
    entities: EntitiesFacts;
    authMode: {
        mode: BitrixAuthMode;
        /** Режим выбран явно (иначе действует умолчание `auto`). */
        stored: boolean;
    };
}

/**
 * Сущности April на портале (агрегат pbx_entities отдела продаж):
 * `legacy` — портал старого мира, сущности ставились не через установку;
 * `uninstalled` — приложение удалено; `blocked` — портал отключён;
 * `component` — статус агрегата (null — агрегата ещё нет).
 */
export type EntitiesFacts =
    | { kind: 'legacy' }
    | { kind: 'uninstalled' }
    | { kind: 'blocked' }
    | { kind: 'component'; status: string | null; reasonCode: string | null };
