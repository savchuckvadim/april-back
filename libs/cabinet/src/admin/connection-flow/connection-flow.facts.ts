import type { BitrixAuthMode } from '@lib/pbx';
import type {
    AppPartCode,
    AppWidgetCode,
} from '@lib/portal-lib/store/app-settings';
import type { ConnectionPortal } from './connection-flow.constants';

/**
 * Факты о портале, из которых строятся шаги мастера подключения. Читает
 * базу {@link ConnectionFlowFactsReader}, раскладывает строки по фактам
 * `toConnectionFlowFacts`; шаги — чистые функции от фактов.
 */
export interface ConnectionFlowFacts {
    portal: ConnectionPortalFacts;
    /** Владелец кабинета портала; null — не назначен. */
    owner: OwnerFacts | null;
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
    install: InstallFacts;
    employees: {
        /** Действующие участники кабинета вместе с владельцем, без заявок. */
        total: number;
        /** Из них без связи с пользователем Битрикс24. */
        unlinked: number;
        /** Есть кто-то, кроме владельца. */
        besidesOwner: boolean;
    };
    widgets: {
        /** Сколько виджетов выбрано в настройке портала `app_widgets`. */
        selected: number;
        /** Пары «место:виджет», которые должны стоять (действующий каталог). */
        expected: string[];
        /** Пары, которые синхронизация поставила (компоненты installed). */
        installed: string[];
    };
    /** Выбранные виджеты по одному, в порядке настройки. */
    chosenWidgets: ChosenWidgetFacts[];
    /** Части приложения, включённые порталу (настройка `enabled_parts`). */
    enabledParts: AppPartCode[];
    /** Сущности отдела продаж — по ним считается шаг мастера. */
    entities: EntitiesFacts;
    /** То же по каждой части приложения. */
    entitiesByPart: Record<AppPartCode, EntitiesFacts>;
    authMode: {
        mode: BitrixAuthMode;
        /** Режим выбран явно (иначе действует умолчание `auto`). */
        stored: boolean;
    };
}

export interface ConnectionPortalFacts extends ConnectionPortal {
    /** Когда строку портала меняли последний раз. */
    updatedAt: Date | null;
}

export interface OwnerFacts {
    name: string;
    email: string | null;
    emailVerified: boolean;
    /** Пароль задан — может входить с сайта. */
    hasPassword: boolean;
    /** Связан с пользователем Битрикс24. */
    linked: boolean;
}

export interface InstallFacts {
    /** Действующая установка (не удалена). */
    active: boolean;
    installedAt: Date | null;
    /** Приложение было установлено и удалено. */
    uninstalledAt: Date | null;
    /** Установка остановилась с ошибкой; step — на каком этапе. */
    failure: { step: string | null } | null;
    /** Последнее обновление токена приложения; null — ещё не было. */
    lastRefresh: { at: Date | null; ok: boolean } | null;
}

/** Выбранный виджет: сколько мест встройки должно стоять и сколько стоит. */
export interface ChosenWidgetFacts {
    code: AppWidgetCode;
    /** Мест встройки по действующему каталогу. */
    expected: number;
    /** Из них стоит — по журналу установки. */
    standing: number;
}

/**
 * Сущности части приложения на портале (агрегат pbx_entities этой части):
 * `legacy` — портал заведён вручную, сущности ставились не через установку
 * приложения, верим отметке сотрудника; `not_installed` — приложения на
 * портале нет; `blocked` — портал отключён; `component` — статус агрегата
 * (null — агрегата ещё нет).
 */
export type EntitiesFacts =
    | { kind: 'legacy'; marked: boolean }
    | { kind: 'not_installed' }
    | { kind: 'blocked' }
    | { kind: 'component'; status: string | null; reasonCode: string | null };
