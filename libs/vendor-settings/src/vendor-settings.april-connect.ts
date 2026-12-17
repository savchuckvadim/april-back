import type { VendorSettingDefinition } from './vendor-settings.registry';
import { validateHttpsUrl } from './vendor-settings.validators';

/**
 * Сервер оплат СБП april-garant.ru («Сервер 2», @lib/april-connect): по счёту
 * выдаёт постоянную ссылку на оплату через ЮKassa.
 */
export const APRIL_CONNECT_PAY_BASE_URL_KEY = 'APRIL_CONNECT_PAY_BASE_URL';
export const APRIL_CONNECT_PAY_API_KEY_KEY = 'APRIL_CONNECT_PAY_API_KEY';

export const APRIL_CONNECT_SETTING_KEYS = [
    APRIL_CONNECT_PAY_BASE_URL_KEY,
    APRIL_CONNECT_PAY_API_KEY_KEY,
] as const;

export const APRIL_CONNECT_PAY_BASE_URL_DEFAULT = 'https://april-garant.ru';

export const APRIL_CONNECT_SETTINGS: readonly VendorSettingDefinition[] = [
    {
        key: APRIL_CONNECT_PAY_BASE_URL_KEY,
        group: 'april-connect',
        label: 'Сервер оплат: адрес',
        description:
            'Адрес сервера, который выдаёт ссылки на оплату счетов через СБП. Пусто — действует адрес по умолчанию.',
        howTo: 'Менять, только если разработчик сервера оплат сообщил новый адрес. Без «/» в конце и без пути /api.',
        secret: false,
        example: APRIL_CONNECT_PAY_BASE_URL_DEFAULT,
        defaultValue: APRIL_CONNECT_PAY_BASE_URL_DEFAULT,
        validate: validateHttpsUrl,
    },
    {
        key: APRIL_CONNECT_PAY_API_KEY_KEY,
        group: 'april-connect',
        label: 'Сервер оплат: ключ API',
        description:
            'Ключ, с которым мы запрашиваем ссылки на оплату (заголовок X-API-Key). Тот же ключ сервер оплат присылает нам в уведомлении об оплате. Хранится зашифрованным. Без ключа ссылки на оплату не создаются.',
        howTo: 'Ключ выдаёт разработчик сервера оплат (переменная PAY_API_KEY на его стороне). Если ключ сменили там — вставьте новый сюда, перезапуск не нужен.',
        secret: true,
        example: 'ключ от разработчика сервера оплат',
    },
];
