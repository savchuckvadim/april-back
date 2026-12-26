import type { VendorSettingDefinition } from './vendor-settings.registry';
import {
    validateEmailAddress,
    validateMailHost,
    validatePort,
} from './vendor-settings.validators';

/**
 * Исходящая почта (SMTP): письма кабинета и коды подключения. Сохраняется из
 * админки только целиком («Настройки → Почта»), чтобы новый сервер не
 * смешался со старым ящиком из окружения.
 */
export const MAIL_HOST_KEY = 'MAIL_HOST';
export const MAIL_PORT_KEY = 'MAIL_PORT';
export const MAIL_LOGIN_KEY = 'MAIL_LOGIN';
export const MAIL_PASSWORD_KEY = 'MAIL_PASSWORD';
export const MAIL_FROM_KEY = 'SMTP_FROM';

export const MAIL_SETTING_KEYS = [
    MAIL_HOST_KEY,
    MAIL_PORT_KEY,
    MAIL_LOGIN_KEY,
    MAIL_PASSWORD_KEY,
    MAIL_FROM_KEY,
] as const;
export type MailSettingKey = (typeof MAIL_SETTING_KEYS)[number];

export const isMailSettingKey = (value: string): value is MailSettingKey =>
    (MAIL_SETTING_KEYS as readonly string[]).includes(value);

const HOW_TO =
    'Задаётся на странице «Настройки» → «Почта» вместе с остальными полями почты.';

export const MAIL_SETTINGS: readonly VendorSettingDefinition[] = [
    {
        key: MAIL_HOST_KEY,
        group: 'mail',
        label: 'Почтовый сервер',
        description: 'Адрес SMTP-сервера, через который уходят письма.',
        howTo: HOW_TO,
        secret: false,
        example: 'smtp.yandex.ru',
        validate: validateMailHost,
    },
    {
        key: MAIL_PORT_KEY,
        group: 'mail',
        label: 'Порт почтового сервера',
        description:
            'Порт SMTP: 465 — шифрование сразу, 587 — после приветствия сервера.',
        howTo: HOW_TO,
        secret: false,
        example: '465',
        validate: validatePort,
    },
    {
        key: MAIL_LOGIN_KEY,
        group: 'mail',
        label: 'Ящик',
        description: 'Полный адрес ящика, под которым отправляются письма.',
        howTo: HOW_TO,
        secret: false,
        example: 'name@example.ru',
        validate: validateEmailAddress,
    },
    {
        key: MAIL_PASSWORD_KEY,
        group: 'mail',
        label: 'Пароль ящика',
        description:
            'Пароль приложения для почтовых программ. Хранится зашифрованным.',
        howTo: HOW_TO,
        secret: true,
        example: 'пароль приложения',
    },
    {
        key: MAIL_FROM_KEY,
        group: 'mail',
        label: 'Отправитель',
        description: 'Адрес, от которого приходят письма; пусто — адрес ящика.',
        howTo: HOW_TO,
        secret: false,
        example: 'name@example.ru',
        validate: validateEmailAddress,
    },
];
