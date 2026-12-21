import type { VendorSettingDefinition } from './vendor-settings.registry';

/**
 * Ключи DaData (dadata.ru): поиск реквизитов организации по ИНН/ОГРН и банка
 * по БИК (@lib/dadata). Сервис российский — прокси не нужен.
 */
export const DADATA_API_KEY_KEY = 'DADATA_API_KEY';
export const DADATA_SECRET_KEY_KEY = 'DADATA_SECRET_KEY';

export const DADATA_SETTING_KEYS = [
    DADATA_API_KEY_KEY,
    DADATA_SECRET_KEY_KEY,
] as const;

export const DADATA_SETTINGS: readonly VendorSettingDefinition[] = [
    {
        key: DADATA_API_KEY_KEY,
        group: 'dadata',
        label: 'DaData: API-ключ',
        description:
            'Ключ для поиска реквизитов организации или ИП по ИНН/ОГРН и банка по БИК. Хранится в базе зашифрованным. Без ключа подтягивание реквизитов выключено, остальное работает как обычно.',
        howTo: 'dadata.ru → войти → Профиль → «API-ключи и лимиты» → скопировать «API-ключ» сюда. Бесплатный тариф — до 10 000 запросов в сутки.',
        secret: true,
        example: 'ключ из личного кабинета DaData',
    },
    {
        key: DADATA_SECRET_KEY_KEY,
        group: 'dadata',
        label: 'DaData: секретный ключ',
        description:
            'Нужен только методам стандартизации адресов и ФИО; поиск по ИНН и БИК обходится одним API-ключом. Хранится зашифрованным.',
        howTo: 'dadata.ru → Профиль → «API-ключи и лимиты» → «Секретный ключ». Можно оставить пустым.',
        secret: true,
        example: 'секретный ключ из личного кабинета DaData',
    },
];
