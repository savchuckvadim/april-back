import {
    CALL_SCAN_CLIENT_CARD_MODES,
    CALL_SCAN_CLIENT_CARD_MODE_DEFAULT,
    CALL_SCAN_SETTLE_MINUTES_RULE,
    CALL_SCAN_SILENCE_ALERT_HOURS_RULE,
    integerSettingValue,
    type CallScanClientCardMode,
} from '@lib/vendor-settings';
import { isOneOf } from '../long-call/long-call-parse.util';

/** Действующие настройки сканера звонков (вендорные, общие для порталов). */
export interface CallScanSettings {
    /** `off` — только звонки из сделки и лида; `on` — ещё и из карточки клиента. */
    clientCardMode: CallScanClientCardMode;
    /** Через сколько минут после конца звонка его можно брать; 0 — сразу. */
    settleMinutes: number;
    /** Тревога «звонков нет»: порог в рабочих часах; 0 — выключена. */
    silenceAlertHours: number;
}

/** Значения настроек по ключам, как их отдаёт читатель настроек вендора. */
export type CallScanSettingValues = Readonly<
    Record<string, string | null | undefined>
>;

/**
 * Значения настроек → действующие. Мусор вместо режима или числа — значение
 * по умолчанию; число вне диапазона — ближайшая граница (как у остальных
 * чисел вендорных настроек).
 */
export function callScanSettingsOf(
    values: CallScanSettingValues,
): CallScanSettings {
    const mode = values.CALL_SCAN_CLIENT_CARD_MODE?.trim();
    return {
        clientCardMode: isOneOf(CALL_SCAN_CLIENT_CARD_MODES, mode)
            ? mode
            : CALL_SCAN_CLIENT_CARD_MODE_DEFAULT,
        settleMinutes: integerSettingValue(
            values.CALL_SCAN_SETTLE_MINUTES,
            CALL_SCAN_SETTLE_MINUTES_RULE,
        ),
        silenceAlertHours: integerSettingValue(
            values.CALL_SCAN_SILENCE_ALERT_HOURS,
            CALL_SCAN_SILENCE_ALERT_HOURS_RULE,
        ),
    };
}
