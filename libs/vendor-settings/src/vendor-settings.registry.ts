/**
 * Реестр настроек вендора: что можно задать в админке, как это называется
 * по-русски, где взять значение и как его проверить. Ключ настройки равен
 * имени переменной окружения, которую она перекрывает, — так одна и та же
 * логика чтения работает и для env, и для админки.
 */

import { CLOUDRU_DEFAULT_MODEL } from '@lib/ai-presets';
import {
    APRIL_CONNECT_SETTING_KEYS,
    APRIL_CONNECT_SETTINGS,
} from './vendor-settings.april-connect';
import {
    CALL_SCAN_SETTING_KEYS,
    CALL_SCAN_SETTINGS,
} from './vendor-settings.call-scan';
import { DADATA_SETTING_KEYS, DADATA_SETTINGS } from './vendor-settings.dadata';
import {
    KONSTRUKTOR_SETTING_KEYS,
    KONSTRUKTOR_SETTINGS,
} from './vendor-settings.konstructor';
import {
    LLM_FALLBACK_SETTINGS,
    LLM_FALLBACK_SETTING_KEYS,
    LLM_GATEWAY_SETTINGS,
    LLM_GATEWAY_SETTING_KEYS,
} from './vendor-settings.llm';
import {
    TELEGRAM_BOT_SETTING_KEYS,
    TELEGRAM_BOT_SETTINGS,
} from './vendor-settings.telegram';
import {
    TRANSCRIPTION_SPEND_SETTING_KEYS,
    TRANSCRIPTION_SPEND_SETTINGS,
    TRANSCRIPTION_WHISPER_SETTING_KEYS,
    TRANSCRIPTION_WHISPER_SETTINGS,
} from './vendor-settings.transcription';
import { validateHosts, validateUrl } from './vendor-settings.validators';

export const VENDOR_SETTING_GROUPS = [
    'egress-proxy',
    'ai-keys',
    'llm-gateway',
    'support',
    'telegram-bots',
    'widgets',
    'konstructor',
    'dadata',
    'april-connect',
] as const;
export type VendorSettingGroup = (typeof VENDOR_SETTING_GROUPS)[number];

/**
 * Адреса фронтов виджетов приложения «April» — `MARKETPLACE_WIDGET_URL_<КОД>`
 * (код виджета в верхнем регистре, дефисы → «_»). Те же имена, что у прежней
 * env-подмены роутера apps/pbx, — env продолжает работать как запасной путь.
 * Каждый код из реестра виджетов (portal-lib `APP_WIDGETS`) обязан иметь
 * ключ — это проверяет тест роутера.
 */
export const WIDGET_URL_SETTING_KEYS = [
    'MARKETPLACE_WIDGET_URL_EVENT_SALES',
    'MARKETPLACE_WIDGET_URL_KONSTRUCTOR',
    'MARKETPLACE_WIDGET_URL_REPORT_SALES',
    'MARKETPLACE_WIDGET_URL_EVENT_SERVICE',
    'MARKETPLACE_WIDGET_URL_KONSTRUCTOR_SERVICE',
    'MARKETPLACE_WIDGET_URL_REPORT_SERVICE',
] as const;

/** Ключ настройки адреса фронта виджета по его коду (`event-sales` → …_EVENT_SALES). */
export function widgetUrlSettingKey(widgetCode: string): string {
    return `MARKETPLACE_WIDGET_URL_${widgetCode.toUpperCase().replace(/-/g, '_')}`;
}

/**
 * Где «Отчёт» открывается в браузере напрямую. Все клиентские фронты стоят
 * на одном домене, «Отчёт» — в его корне; адреса виджетов выше — это будущие
 * отдельные домены, на них страницы по ссылке не открываются.
 */
export const REPORT_SALES_PUBLIC_URL_DEFAULT = 'https://next.april-app.ru';

export const VENDOR_SETTING_KEYS = [
    'EGRESS_PROXY_URL',
    'EGRESS_PROXY_TOKEN',
    'EGRESS_PROXY_HOSTS',
    'GROQ_API_KEY',
    'CLOUDRU_API_KEY',
    'CLOUDRU_MODEL',
    'ANTHROPIC_API_KEY',
    ...LLM_FALLBACK_SETTING_KEYS,
    ...LLM_GATEWAY_SETTING_KEYS,
    ...CALL_SCAN_SETTING_KEYS,
    ...TRANSCRIPTION_SPEND_SETTING_KEYS,
    ...TRANSCRIPTION_WHISPER_SETTING_KEYS,
    ...TELEGRAM_BOT_SETTING_KEYS,
    ...WIDGET_URL_SETTING_KEYS,
    ...KONSTRUKTOR_SETTING_KEYS,
    ...DADATA_SETTING_KEYS,
    ...APRIL_CONNECT_SETTING_KEYS,
    'REPORT_SALES_PUBLIC_URL',
    'SUPPORT_CHAT_URL',
] as const;
export type VendorSettingKey = (typeof VENDOR_SETTING_KEYS)[number];

export interface VendorSettingGroupInfo {
    title: string;
    description: string;
}

export interface VendorSettingDefinition {
    key: VendorSettingKey;
    group: VendorSettingGroup;
    /** Название поля в админке. */
    label: string;
    /** Что делает настройка и на что влияет. */
    description: string;
    /** Где взять значение и как заполнить — шаги для администратора. */
    howTo: string;
    /** Секрет: хранится зашифрованным, наружу отдаётся маска. */
    secret: boolean;
    /** Пример значения для подсказки в поле. */
    example: string;
    /**
     * Значение по умолчанию — действует, когда не задано ни в админке, ни в
     * окружении. Его применяет потребитель (у чисел шлюза — правило
     * LLM_INTEGER_SETTING_RULES), здесь — чтобы админка показала «по
     * умолчанию N», а не «не задано нигде».
     */
    defaultValue?: string;
    /** Проверка значения перед сохранением: текст ошибки по-русски или null. */
    validate?: (value: string) => string | null;
}

export const VENDOR_SETTING_GROUP_INFO: Readonly<
    Record<VendorSettingGroup, VendorSettingGroupInfo>
> = {
    'egress-proxy': {
        title: 'Исходящий прокси за рубеж',
        description:
            'Сервисы за пределами России (Groq, OpenAI, Anthropic, Telegram) с наших серверов напрямую не отвечают. Вызовы к хостам из списка уходят через наш прокси на европейском сервере. Российские сервисы (Битрикс, Яндекс, VibeCode, Cloud.ru) идут напрямую.',
    },
    'ai-keys': {
        title: 'Ключи AI-сервисов приложения',
        description:
            'Запасной поставщик разборов на случай отказа или подорожания VibeCode и резерв транскрибации. Запасной поставщик разборов у портала один: креды LLM в карточке портала, иначе свой (адрес и модель ниже), иначе ключ Cloud.ru, иначе ключ Groq. Если не ответил и он, дальше никого — звонок дозаполнит догон. Какой поставщик действует у портала сейчас, показывает чек-лист «Поставщики AI» в настройках AI портала.',
    },
    'llm-gateway': {
        title: 'Разборы звонков: очередь к модели, ожидание и предохранитель',
        description:
            'Как приложения April ходят к модели. Запросы к VibeCode идут через очередь с пределом одновременных запросов, у каждого запроса есть срок ожидания ответа. Серия сбоев ставит поставщика на паузу, и запросы идут к запасному. Сорвавшиеся разборы звонков дозаполняет ежечасный догон. Здесь же включаются разбор очень длинных разговоров по частям и склейка нескольких записей одного разговора и настраивается, какие звонки берёт сканер: все звонки сотрудников отдела продаж или только из сделки и лида, выдержка после конца звонка и тревога «звонков нет». Значения действуют в течение минуты, без перезапуска. Пустое поле — действует значение по умолчанию (оно показано у поля); значение, заданное здесь, важнее переменной окружения с тем же именем в любом приложении.',
    },
    support: {
        title: 'Модуль технической поддержки',
        description:
            'Ключи сервисов, которыми пользуется бот поддержки и монитор обращений, и ссылка на чат поддержки, которую клиенты видят в «Отчёте».',
    },
    'telegram-bots': {
        title: 'Telegram-боты',
        description:
            'У April три бота, у каждого своя задача — не путайте токены. Поддержка — для сотрудников April (сигналы линии, ИИ-помощник). Клиентский — для клиентов (отчёты и уведомления; чат привязывается кодом из кабинета). Бот тревог разработчика задаётся только в окружении сервера (TELEGRAM_BOT_TOKEN): он должен работать, даже когда недоступна база с этими настройками. Сверху показано, какой бот сейчас стоит в каждом поле.',
    },
    widgets: {
        title: 'Виджеты приложения April: адреса фронтов',
        description:
            'Куда открывается каждый виджет (вкладка в карточке, пункт меню). В Битриксе привязан постоянный адрес нашего сервера, а он уже перенаправляет на фронт отсюда — смена адреса действует на всех порталах в течение минуты, переустанавливать виджеты не нужно. Пусто — адрес по умолчанию.',
    },
    konstructor: {
        title: 'Конструктор КП: цены',
        description:
            'Настройки расчёта цен в конструкторе коммерческих предложений, общие для всех порталов. Значения действуют в течение минуты, без перезапуска. Пустое поле — действует значение по умолчанию (оно показано у поля).',
    },
    dadata: {
        title: 'DaData: реквизиты организаций и банков',
        description:
            'Ключи сервиса dadata.ru: поиск организации или ИП по ИНН/ОГРН и банка по БИК. Значения действуют в течение минуты, без перезапуска. Сервис российский, прокси не нужен.',
    },
    'april-connect': {
        title: 'Сервер оплат СБП (april-garant.ru)',
        description:
            'Сервер, который по счёту выдаёт клиенту постоянную ссылку на оплату через СБП (ЮKassa) и сообщает нам об оплате. Значения действуют в течение минуты, без перезапуска.',
    },
};

export const VENDOR_SETTINGS: readonly VendorSettingDefinition[] = [
    {
        key: 'EGRESS_PROXY_URL',
        group: 'egress-proxy',
        label: 'Адрес прокси',
        description:
            'Адрес нашего прокси с префиксом пути. Пока не задан ни здесь, ни в окружении, все вызовы идут напрямую.',
        howTo: 'Прокси развёрнут в Dokploy на европейском сервере: панель panel.divan.group → проект «april» → сервис «ai-egress-proxy» → вкладка Domains. Возьмите домен оттуда и добавьте «/p» в конце: https://eu-proxy.april-app.ru/p. Домен должен указывать на сервер A-записью в DNS.',
        secret: false,
        example: 'https://eu-proxy.april-app.ru/p',
        validate: validateUrl,
    },
    {
        key: 'EGRESS_PROXY_TOKEN',
        group: 'egress-proxy',
        label: 'Токен прокси',
        description:
            'Прокси пропускает только запросы с этим токеном в заголовке X-Egress-Token. Хранится зашифрованным.',
        howTo: 'Dokploy → проект «april» → сервис «ai-egress-proxy» → вкладка Environment, переменная EGRESS_TOKEN. Если меняете токен, меняйте его в обоих местах и нажмите Redeploy у сервиса.',
        secret: true,
        example: 'строка из 64 знаков',
    },
    {
        key: 'EGRESS_PROXY_HOSTS',
        group: 'egress-proxy',
        label: 'Хосты через прокси',
        description:
            'Какие адреса ходят через прокси, через запятую. Запись вида .googleapis.com включает все поддомены. Остальные хосты идут напрямую.',
        howTo: 'Например: api.groq.com, api.openai.com, api.anthropic.com, api.telegram.org. Каждый хост должен быть разрешён и на самом прокси: Dokploy → сервис «ai-egress-proxy» → вкладка Mounts → файл allowed-hosts.conf, строка «хост 1;», затем Redeploy. Российские сервисы (Битрикс, Яндекс, VibeCode, Cloud.ru) сюда не добавлять.',
        secret: false,
        example: 'api.groq.com, api.telegram.org',
        validate: validateHosts,
    },
    {
        key: 'GROQ_API_KEY',
        group: 'ai-keys',
        label: 'Ключ Groq',
        description:
            'Один ключ закрывает два резерва: запасной LLM разборов (после Cloud.ru, если он задан) и резервную транскрибацию Whisper, когда нет своего Whisper-сервиса. Сервис за рубежом, нужен прокси.',
        howTo: 'console.groq.com → API Keys → Create API Key, скопировать ключ сюда. Добавьте api.groq.com в хосты прокси. Лимит файла на бесплатном тарифе 25 МБ (около 25 минут записи).',
        secret: true,
        example: 'gsk_…',
    },
    {
        key: 'CLOUDRU_API_KEY',
        group: 'ai-keys',
        label: 'Ключ Cloud.ru',
        description:
            'Российское облако Сбера, модели по OpenAI-совместимому API. При заданном ключе Cloud.ru становится запасным поставщиком разборов впереди Groq; прокси не нужен, данные остаются в России. Какой моделью отвечать, задаёт соседнее поле «Модель Cloud.ru». Модели «cloudru» для резюме и рекомендаций ключ отсюда не передаётся: она читает ключ и модель только из окружения сервера.',
        howTo: 'console.cloud.ru → Evolution Foundation Models (AI Factory) → API-ключи → создать ключ. Модель задаётся в поле «Модель Cloud.ru»: берите только модели с пометкой «Данные остаются в РФ», «внешние» модели каталога (Claude, GPT, Gemini) уводят данные за рубеж.',
        secret: true,
        example: 'ключ из консоли Cloud.ru',
    },
    {
        key: 'CLOUDRU_MODEL',
        group: 'ai-keys',
        label: 'Модель Cloud.ru',
        description:
            'Какой моделью Cloud.ru отвечает запасной разбор, когда задан «Ключ Cloud.ru». Пусто — действует модель по умолчанию, она показана у поля.',
        howTo: 'console.cloud.ru → Foundation Models → Модели → карточка модели → кнопка «Использовать»: имя — в строке model примера вызова, пишется с автором через косую черту, как в примере у поля. Берите модели с пометкой «Данные остаются в РФ». Если модель убрали из каталога, запасной разбор перестаёт отвечать — тогда впишите здесь имя живой модели, выкладка не нужна.',
        secret: false,
        example: CLOUDRU_DEFAULT_MODEL,
        defaultValue: CLOUDRU_DEFAULT_MODEL,
    },
    ...LLM_FALLBACK_SETTINGS,
    ...LLM_GATEWAY_SETTINGS,
    ...CALL_SCAN_SETTINGS,
    ...TRANSCRIPTION_SPEND_SETTINGS,
    ...TRANSCRIPTION_WHISPER_SETTINGS,
    {
        key: 'ANTHROPIC_API_KEY',
        group: 'support',
        label: 'Ключ Claude API (Anthropic)',
        description:
            'Ключ для ответов Claude в модуле технической поддержки. Пока ключ только хранится: подключение модуля поддержки к Claude — следующий шаг. Сервис за рубежом, нужен прокси.',
        howTo: 'console.anthropic.com → API Keys → Create Key, скопировать ключ сюда. Добавьте api.anthropic.com в хосты прокси.',
        secret: true,
        example: 'sk-ant-…',
    },
    {
        key: 'SUPPORT_CHAT_URL',
        group: 'support',
        label: 'Ссылка на чат поддержки для клиентов',
        description:
            'Адрес чата открытой линии поддержки. Открывается в новом окне по кнопке с телефонной трубкой в шапке «Отчёта». Пусто — кнопки нет. Действует в течение минуты.',
        howTo: 'Битрикс24 портала поддержки → Контакт-центр → Онлайн-чат (или Открытые линии → нужная линия) → ссылка на публичную страницу чата. Скопируйте адрес целиком, с https://.',
        secret: false,
        example: 'https://april-dev.bitrix24.ru/online/support',
        validate: validateUrl,
    },
    ...TELEGRAM_BOT_SETTINGS,
    ...KONSTRUKTOR_SETTINGS,
    ...DADATA_SETTINGS,
    ...APRIL_CONNECT_SETTINGS,
    widgetUrl(
        'MARKETPLACE_WIDGET_URL_EVENT_SALES',
        'Звонки (отдел продаж)',
        'https://event-sales.april-app.ru/',
    ),
    widgetUrl(
        'MARKETPLACE_WIDGET_URL_KONSTRUCTOR',
        'Конструктор КП',
        'https://konstructor.april-app.ru/',
    ),
    widgetUrl(
        'MARKETPLACE_WIDGET_URL_REPORT_SALES',
        'Отчёт ОП KPI',
        'https://kpi-sales.april-app.ru/',
    ),
    widgetUrl(
        'MARKETPLACE_WIDGET_URL_EVENT_SERVICE',
        'Звонки (сервис)',
        'https://event-service.april-app.ru/',
    ),
    widgetUrl(
        'MARKETPLACE_WIDGET_URL_KONSTRUCTOR_SERVICE',
        'Конструктор КП (сервис)',
        'https://konstructor.april-app.ru/',
    ),
    widgetUrl(
        'MARKETPLACE_WIDGET_URL_REPORT_SERVICE',
        'Отчёт КЦ KPI',
        'https://kpi-service.april-app.ru/',
    ),
    {
        key: 'REPORT_SALES_PUBLIC_URL',
        group: 'widgets',
        label: 'Сайт «Отчёта»: адрес страниц по ссылке',
        description: `Адрес сайта, на котором страницы «Отчёта» открываются по ссылке без входа — страница разбора звонка. От него строятся ссылки «Открыть разбор звонка» в ленте Битрикс24 и «Страница разбора» в «Отчёте». Пусто — ${REPORT_SALES_PUBLIC_URL_DEFAULT}. Действует в течение минуты.`,
        howTo: 'Адрес, по которому «Отчёт» открывается в браузере напрямую, без пути страницы. Сейчас все фронты стоят на next.april-app.ru, «Отчёт» — в корне. Менять только при переезде «Отчёта» на другой адрес; после замены откройте любую ссылку «Страница разбора» и убедитесь, что она работает.',
        secret: false,
        example: REPORT_SALES_PUBLIC_URL_DEFAULT,
        defaultValue: REPORT_SALES_PUBLIC_URL_DEFAULT,
        validate: validateUrl,
    },
];

/**
 * Описание адреса фронта виджета. Значение по умолчанию живёт в манифесте
 * роутера apps/pbx (`MARKETPLACE_WIDGETS[].frontUrl`) — здесь только пример.
 */
function widgetUrl(
    key: (typeof WIDGET_URL_SETTING_KEYS)[number],
    title: string,
    defaultUrl: string,
): VendorSettingDefinition {
    return {
        key,
        group: 'widgets',
        label: `Виджет «${title}»: адрес фронта`,
        description: `Куда роутер April перенаправляет открытие виджета «${title}» на всех порталах. Пусто — адрес по умолчанию ${defaultUrl}. Действует в течение минуты, переустанавливать виджеты не нужно.`,
        howTo: 'Полный адрес страницы виджета, которая работает внутри Битрикс24 (в iframe). Перед заменой проверьте новый фронт на тестовом портале.',
        secret: false,
        example: defaultUrl,
        validate: validateUrl,
    };
}

export const isVendorSettingKey = (value: string): value is VendorSettingKey =>
    (VENDOR_SETTING_KEYS as readonly string[]).includes(value);

/** Описание настройки по ключу; неизвестный ключ — ошибка программиста. */
export function vendorSettingOf(
    key: VendorSettingKey,
): VendorSettingDefinition {
    const definition = VENDOR_SETTINGS.find(item => item.key === key);
    if (!definition) throw new Error(`Нет описания настройки ${key}`);
    return definition;
}

/** Ключи, которые хранятся зашифрованными. */
export const VENDOR_SECRET_KEYS: readonly VendorSettingKey[] =
    VENDOR_SETTINGS.filter(item => item.secret).map(item => item.key);
