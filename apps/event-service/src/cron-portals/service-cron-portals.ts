import {
    EnumPortalAppCode,
    getStoredAppSettingKeys,
    PORTAL_APP_SETTINGS_SCHEMA,
    PortalAppSettingsRecord,
} from '@lib/portal-lib/store/app-settings';

/** Переключатели расписаний в настройках приложения «Отдел сервиса». */
export type ServiceCronSwitch =
    | 'signalsEnabled'
    | 'dealStagesEnabled'
    | 'dealCheckEnabled'
    | 'actsRefreshEnabled';

/** Портал, на котором расписания работали до появления настроек. */
export const SERVICE_CRON_LEGACY_DOMAIN = 'gsr.bitrix24.ru';

/**
 * Где расписание включено, пока на портале ничего не задано. Прежние
 * расписания остаются на gsr, новая обработка сигналов — нигде: выкладка
 * сама ничего не включает и не выключает.
 */
const ENABLED_BY_DEFAULT: Record<ServiceCronSwitch, readonly string[]> = {
    signalsEnabled: [],
    dealStagesEnabled: [SERVICE_CRON_LEGACY_DOMAIN],
    dealCheckEnabled: [SERVICE_CRON_LEGACY_DOMAIN],
    actsRefreshEnabled: [SERVICE_CRON_LEGACY_DOMAIN],
};

const SETTINGS = PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.eventService];

/**
 * Решение портала: `true` / `false` — задано в админке, `null` — не задано
 * (или в базе лежит значение чужого типа), действует порядок по умолчанию.
 */
const storedDecision = (
    row: PortalAppSettingsRecord,
    key: ServiceCronSwitch,
): boolean | null => {
    const stored = getStoredAppSettingKeys(
        EnumPortalAppCode.eventService,
        row.settings,
    );
    return stored.includes(key)
        ? row.settings[SETTINGS[key].code] === true
        : null;
};

/** Порталы, на которых расписание включено, по алфавиту. */
export const resolveServiceCronPortals = (
    rows: readonly PortalAppSettingsRecord[],
    key: ServiceCronSwitch,
): string[] => {
    // Домены сравниваются без учёта регистра — так же их сравнивает база.
    const enabled = new Map(
        ENABLED_BY_DEFAULT[key].map(domain => [domain.toLowerCase(), domain]),
    );
    for (const row of rows) {
        const decision = storedDecision(row, key);
        if (decision === null) continue;
        const id = row.domain.toLowerCase();
        if (decision) enabled.set(id, row.domain);
        else enabled.delete(id);
    }
    return [...enabled.values()].sort((a, b) => a.localeCompare(b));
};
