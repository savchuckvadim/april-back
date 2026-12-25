import type {
    EnumPortalAppCode,
    PortalAppSettingsResolved,
} from '@lib/portal-lib/store/app-settings';
import { BitrixAuthMode, parseBitrixAuthMode } from '@lib/pbx';

export interface AuthModeState {
    mode: BitrixAuthMode;
    /** Режим выбран явно (иначе действует умолчание `auto`). */
    stored: boolean;
}

/** Режим авторизации бэкенда из прочитанных настроек портала. */
export function authModeStateOf(
    settings: PortalAppSettingsResolved<EnumPortalAppCode.portal>,
): AuthModeState {
    return {
        mode: parseBitrixAuthMode(settings.values.bitrixAuthMode),
        stored: settings.storedKeys.includes('bitrixAuthMode'),
    };
}
