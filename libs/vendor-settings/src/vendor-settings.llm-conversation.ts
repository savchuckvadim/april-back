import {
    LLM_SETTING_LIVE_HINT as LIVE,
    integerSetting,
} from './vendor-settings.llm-rules';
import type { VendorSettingDefinition } from './vendor-settings.registry';
import { oneOf } from './vendor-settings.validators';

/**
 * Настройки склейки записей звонка в один разговор (группа «llm-gateway»):
 * выключатель, окно между записями, перезвон из другой карточки CRM и пауза
 * для него. Читает их сервис event-sales; в админке они — часть группы шлюза
 * модели (LLM_GATEWAY_SETTINGS в vendor-settings.llm.ts).
 */

/**
 * Несколько записей одного звонка — один разговор: выключатель. `off` —
 * каждая запись разбирается отдельно, как раньше; `on` — записи, между
 * которыми оборвалась связь, склеиваются, разбор стоит у последней записи.
 */
export const CALL_CONVERSATION_MODES = ['off', 'on'] as const;
export type CallConversationMode = (typeof CALL_CONVERSATION_MODES)[number];
export const CALL_CONVERSATION_MODE_DEFAULT: CallConversationMode = 'off';

/**
 * Склейка записей, привязанных к разным карточкам CRM (менеджер перезвонил из
 * контакта вместо сделки, из другой сделки): `off` — такие записи не ищутся
 * вовсе, как раньше; `shadow` — разбор как при `off`, а пары дополнительно
 * ищутся и проверяются моделью, ответ пишется в журнал (каждая пара один
 * раз), записи не склеиваются; `on` — склеиваются.
 */
export const CALL_CONVERSATION_OTHER_ENTITY_MODES = [
    'off',
    'shadow',
    'on',
] as const;
export type CallConversationOtherEntityMode =
    (typeof CALL_CONVERSATION_OTHER_ENTITY_MODES)[number];
export const CALL_CONVERSATION_OTHER_ENTITY_MODE_DEFAULT: CallConversationOtherEntityMode =
    'off';

/** Настройки склейки записей в один разговор — их читает сервис event-sales. */
export const CALL_CONVERSATION_SETTING_KEYS = [
    'CALL_CONVERSATION_MODE',
    'CALL_CONVERSATION_WINDOW_MIN',
    'CALL_CONVERSATION_OTHER_ENTITY_MODE',
    'CALL_CONVERSATION_OTHER_ENTITY_WINDOW_MIN',
] as const;

export const CALL_CONVERSATION_SETTINGS: readonly VendorSettingDefinition[] = [
    {
        key: 'CALL_CONVERSATION_MODE',
        group: 'llm-gateway',
        label: 'Несколько записей — один разговор',
        description:
            'Если связь оборвалась и разговор продолжился следующей записью, записи разбираются как один разговор. Разбор стоит у последней записи, остальные показываются как её части. Выключено — каждая запись разбирается отдельно, как раньше. По умолчанию выключено.',
        howTo: `Впишите on, чтобы включить, или off, чтобы выключить. Сначала проверьте на нескольких звонках с оборвавшейся связью, что записи склеились верно. ${LIVE}`,
        secret: false,
        example: CALL_CONVERSATION_MODE_DEFAULT,
        defaultValue: CALL_CONVERSATION_MODE_DEFAULT,
        validate: oneOf(CALL_CONVERSATION_MODES),
    },
    integerSetting('CALL_CONVERSATION_WINDOW_MIN', 'llm-gateway', {
        label: 'Несколько записей: сколько минут между записями считать одним разговором',
        description:
            'Следующая запись того же менеджера по той же сделке считается продолжением, если началась не позже этого числа минут после конца предыдущей и модель подтвердила по тексту, что это тот же разговор. Работает, когда включена склейка записей. По умолчанию 30.',
        howTo: `Меньше — склеивается меньше записей и проверок у модели меньше. Больше — находится и долгий перезвон, но проверяется больше записей, которые одним разговором не были. ${LIVE}`,
    }),
    {
        key: 'CALL_CONVERSATION_OTHER_ENTITY_MODE',
        group: 'llm-gateway',
        label: 'Несколько записей: перезвон из другой карточки',
        description:
            'Склеивать ли записи, привязанные к разным карточкам: менеджер перезвонил из карточки контакта вместо сделки или из другой сделки. Выключено — ищутся только записи той же карточки, как раньше. Теневой режим — разбор идёт ровно как при выключенном, а дополнительно такие пары проверяются моделью и пишутся в журнал строкой «теневая проверка», каждая пара один раз (повторный ответ из кэша в журнал не пишется); записи не склеиваются и ничего не помечается. Ответы теневой проверки сохраняются на 30 дней: после переключения на «включено» по этим парам модель заново не спрашивается. Включено — записи склеиваются, если модель уверенно подтвердила тот же разговор с тем же собеседником. Ошибочную склейку назад не разобрать, поэтому по умолчанию выключено. Работает, когда включена склейка записей.',
        howTo: `Впишите off, shadow или on. Сначала включите shadow на несколько дней и посмотрите в журнале строки «теневая проверка»: сколько пар нашлось, что ответила модель и сколько это стоило. Выключать после «включено» лучше, когда очередь разборов пуста: уже поставленный разбор склеит записи по прежнему решению, а если рядом есть запись в той же карточке, ранняя запись может остаться без разбора. ${LIVE}`,
        secret: false,
        example: CALL_CONVERSATION_OTHER_ENTITY_MODE_DEFAULT,
        defaultValue: CALL_CONVERSATION_OTHER_ENTITY_MODE_DEFAULT,
        validate: oneOf(CALL_CONVERSATION_OTHER_ENTITY_MODES),
    },
    integerSetting('CALL_CONVERSATION_OTHER_ENTITY_WINDOW_MIN', 'llm-gateway', {
        label: 'Несколько записей: пауза для перезвона из другой карточки, минут',
        description:
            'Запись из другой карточки считается возможным продолжением, только если началась не позже этого числа минут после конца предыдущей. Больше окна склейки записей не действует: тогда действует оно. Работает, когда перезвон из другой карточки включён или в теневом режиме. По умолчанию 10.',
        howTo: `Меньше — меньше пар на проверку и меньше риск склеить звонки двум разным клиентам подряд. ${LIVE}`,
    }),
];
