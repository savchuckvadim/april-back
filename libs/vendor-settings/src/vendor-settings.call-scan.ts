import type { VendorSettingDefinition } from './vendor-settings.registry';
import {
    type IntegerSettingRule,
    integerInRange,
    oneOf,
} from './vendor-settings.validators';

/**
 * Настройки сканера звонков (28.11.2026, решение владельца): как сканер
 * выбирает звонки для распознавания и разбора. Лежат в группе «Разборы
 * звонков» (llm-gateway) — другой группы про разбор звонков в реестре нет.
 * Читает их сервис сканера event-sales; значение из админки действует в
 * течение минуты без перезапуска, env с тем же именем — запасной путь.
 */

/**
 * Все звонки сотрудников ОП (решение владельца 30.11.2026): `off` — берутся
 * только звонки из сделки и лида, как раньше; `on` — звонок сотрудника берётся,
 * к чему бы ни было привязано его дело (сделка, лид, контакт, компания,
 * смарт-процесс). Сделка ищется только для контекста: нашлась — разбор
 * привязывается к ней, нет — к компании или контакту, без карточки в Битриксе.
 */
export const CALL_SCAN_CLIENT_CARD_MODES = ['off', 'on'] as const;
export type CallScanClientCardMode =
    (typeof CALL_SCAN_CLIENT_CARD_MODES)[number];
export const CALL_SCAN_CLIENT_CARD_MODE_DEFAULT: CallScanClientCardMode = 'off';

/**
 * Выдержка после конца звонка, минут: в первые минуты портал отдаёт вместо
 * записи заглушку («Пожалуйста подождите завершение обработки»). 0 —
 * выдержки нет, звонок берётся сразу, как раньше.
 */
export const CALL_SCAN_SETTLE_MINUTES_RULE = {
    min: 0,
    max: 60,
    defaultValue: 10,
} as const satisfies IntegerSettingRule;

/**
 * Тревога «звонков нет», рабочих часов: если в рабочее время портала (будни,
 * 10:00–18:00) у сотрудников отдела продаж нет новых звонков дольше стольких
 * часов, в Telegram уходит одно сообщение на портал в сутки. 0 — выключена.
 */
export const CALL_SCAN_SILENCE_ALERT_HOURS_RULE = {
    min: 0,
    max: 24,
    defaultValue: 4,
} as const satisfies IntegerSettingRule;

/** Настройки сканера звонков — их читает сервис event-sales. */
export const CALL_SCAN_SETTING_KEYS = [
    'CALL_SCAN_CLIENT_CARD_MODE',
    'CALL_SCAN_SETTLE_MINUTES',
    'CALL_SCAN_SILENCE_ALERT_HOURS',
] as const;

const LIVE = 'Действует в течение минуты, перезапуск не нужен.';

export const CALL_SCAN_SETTINGS: readonly VendorSettingDefinition[] = [
    {
        key: 'CALL_SCAN_CLIENT_CARD_MODE',
        group: 'llm-gateway',
        label: 'Звонки: брать все звонки сотрудников отдела продаж',
        description:
            'Звонок сотрудника из списка берётся в разбор, к чему бы ни было привязано его дело: к сделке, лиду, контакту, компании или карточке смарт-процесса. Выключено — берутся только звонки из сделки и лида.',
        howTo: `Впишите on, чтобы включить, или off, чтобы выключить. По умолчанию выключено. Настройка общая для всех порталов. Если у звонка нет сделки, разбор привязывается к компании или контакту и остаётся только в базе: карточки в Битриксе у него нет. Включение увеличивает число разбираемых звонков и расход на распознавание и разбор: сначала посчитайте режимом подсчёта в догоне за период, сколько звонков добавится. ${LIVE}`,
        secret: false,
        example: CALL_SCAN_CLIENT_CARD_MODE_DEFAULT,
        defaultValue: CALL_SCAN_CLIENT_CARD_MODE_DEFAULT,
        validate: oneOf(CALL_SCAN_CLIENT_CARD_MODES),
    },
    {
        key: 'CALL_SCAN_SETTLE_MINUTES',
        group: 'llm-gateway',
        label: 'Звонки: сколько минут ждать после конца звонка',
        description:
            'Звонок берётся в распознавание не раньше, чем через столько минут после его окончания: в первые минуты портал отдаёт вместо записи заглушку. 0 — брать сразу.',
        howTo: `Число минут от 0 до 60, по умолчанию 10. Настройка общая для всех порталов. Пропущенный звонок берётся следующим обходом, он не теряется. ${LIVE}`,
        secret: false,
        example: String(CALL_SCAN_SETTLE_MINUTES_RULE.defaultValue),
        defaultValue: String(CALL_SCAN_SETTLE_MINUTES_RULE.defaultValue),
        validate: integerInRange(CALL_SCAN_SETTLE_MINUTES_RULE),
    },
    {
        key: 'CALL_SCAN_SILENCE_ALERT_HOURS',
        group: 'llm-gateway',
        label: 'Звонки: тревога, если столько часов нет новых звонков',
        description:
            'Если в рабочее время (будни с 10:00 до 18:00 по времени портала, по календарю портала) у сотрудников отдела продаж нет новых звонков дольше стольких рабочих часов, в Telegram приходит одно сообщение в сутки на портал: пора проверить телефонию и список сотрудников. Ночью и в выходные тревоги нет. 0 — тревога выключена.',
        howTo: `Число рабочих часов от 0 до 24, по умолчанию 4. Настройка общая для всех порталов. ${LIVE}`,
        secret: false,
        example: String(CALL_SCAN_SILENCE_ALERT_HOURS_RULE.defaultValue),
        defaultValue: String(CALL_SCAN_SILENCE_ALERT_HOURS_RULE.defaultValue),
        validate: integerInRange(CALL_SCAN_SILENCE_ALERT_HOURS_RULE),
    },
];
