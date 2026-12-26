import { CLOUDRU_DEFAULT_MODEL } from '@lib/ai-presets';
import { envOnlyReader } from '../vendor-settings.contract';
import {
    LLM_FALLBACK_SETTING_KEYS,
    LLM_GATEWAY_SETTING_KEYS,
    LLM_INTEGER_SETTING_RULES,
    type LlmIntegerSettingKey,
} from '../vendor-settings.llm';
import { TELEGRAM_BOT_TOKEN_SETTING_KEYS } from '../vendor-settings.telegram';
import { TRANSCRIPTION_SPEND_SETTING_RULES } from '../vendor-settings.transcription';
import {
    VENDOR_SECRET_KEYS,
    VENDOR_SETTINGS,
    VENDOR_SETTING_GROUPS,
    VENDOR_SETTING_GROUP_INFO,
    VENDOR_SETTING_KEYS,
    type VendorSettingKey,
    isVendorSettingKey,
    vendorSettingOf,
} from '../vendor-settings.registry';
import {
    decimalSettingValue,
    integerSettingValue,
} from '../vendor-settings.validators';
import {
    parseWidgetPlaceList,
    parseWidgetPlaces,
    WIDGET_SETTING_KEYS,
    widgetPlacesSettingKey,
    widgetTitleSettingKey,
    widgetUrlSettingKey,
} from '../vendor-settings.widgets';
import { APP_WIDGET_CODES } from '@lib/portal-lib/store/app-settings/lib/app-widgets.registry';

describe('реестр настроек вендора', () => {
    it('каждый ключ описан ровно один раз, с группой из справочника и текстами для админки', () => {
        expect(VENDOR_SETTINGS.map(item => item.key).sort()).toEqual(
            [...VENDOR_SETTING_KEYS].sort(),
        );
        for (const item of VENDOR_SETTINGS) {
            expect(VENDOR_SETTING_GROUP_INFO[item.group]).toBeDefined();
            expect(item.label.length).toBeGreaterThan(3);
            expect(item.description.length).toBeGreaterThan(20);
            expect(item.howTo.length).toBeGreaterThan(20);
            expect(item.example.length).toBeGreaterThan(0);
        }
        expect(isVendorSettingKey('GROQ_API_KEY')).toBe(true);
        expect(isVendorSettingKey('DATABASE_URL')).toBe(false);
        expect(() => vendorSettingOf('NOPE' as never)).toThrow('Нет описания');
    });

    it('ключи и токен — секреты, адрес и хосты прокси — нет', () => {
        expect([...VENDOR_SECRET_KEYS].sort()).toEqual([
            'ANTHROPIC_API_KEY',
            'APRIL_CONNECT_PAY_API_KEY',
            'CABINET_TELEGRAM_BOT_TOKEN',
            'CLOUDRU_API_KEY',
            'DADATA_API_KEY',
            'DADATA_SECRET_KEY',
            'EGRESS_PROXY_TOKEN',
            'GROQ_API_KEY',
            'LLM_FALLBACK_API_KEY',
            'MAIL_PASSWORD',
            'SUPPORT_TELEGRAM_BOT_TOKEN',
        ]);
    });

    it('Telegram-боты: все токены — секреты одной группы, чат поддержки — число', () => {
        for (const key of TELEGRAM_BOT_TOKEN_SETTING_KEYS) {
            const item = vendorSettingOf(key);
            expect(item.secret).toBe(true);
            expect(item.group).toBe('telegram-bots');
            expect(item.howTo).toContain('Если токен утёк');
        }
        const chat = vendorSettingOf('SUPPORT_TELEGRAM_CHAT_ID').validate!;
        expect(chat('-1001234567890')).toBeNull();
        expect(chat('123456789')).toBeNull();
        expect(chat('@support_chat')).toContain('число');
    });

    it('проверки: адрес прокси — полный https, хосты — имена через запятую', () => {
        const url = vendorSettingOf('EGRESS_PROXY_URL').validate!;
        expect(url('https://eu-proxy.april-app.ru/p')).toBeNull();
        expect(url('eu-proxy.april-app.ru/p')).toContain('https://');
        expect(url('ftp://x.y/p')).toContain('https://');

        const hosts = vendorSettingOf('EGRESS_PROXY_HOSTS').validate!;
        expect(hosts('api.groq.com, .googleapis.com')).toBeNull();
        expect(hosts('https://api.groq.com')).toContain(
            'не похоже на имя хоста',
        );
        expect(hosts(' , ')).toContain('хотя бы один хост');
    });
});

/**
 * Страницы «Отчёта» по ссылке (17.11.2026): ссылки на разбор звонка вели на
 * адрес виджета — будущий домен, который ещё не открывается.
 */
describe('реестр: сайт «Отчёта» для страниц по ссылке', () => {
    it('по умолчанию — домен, где фронты стоят сейчас; адрес виджета — другой', () => {
        const setting = vendorSettingOf('REPORT_SALES_PUBLIC_URL');
        expect(setting.defaultValue).toBe('https://next.april-app.ru');
        expect(setting.example).toBe(setting.defaultValue);
        expect(setting.secret).toBe(false);
        expect(setting.validate?.('https://next.april-app.ru')).toBeNull();
        expect(setting.validate?.('next.april-app.ru')).toContain('https://');
        // Виджет «Отчёта» — страница внутри Битрикс24, а не корень сайта.
        expect(
            vendorSettingOf('MARKETPLACE_WIDGET_URL_REPORT_SALES').example,
        ).not.toBe(setting.defaultValue);
    });
});

/**
 * Виджеты из админки (15.12.2026): название и места встройки меняются без
 * выкладки, коды виджетов — только в коде.
 */
describe('реестр: виджеты приложения', () => {
    it('у каждого виджета реестра есть ключи адреса, названия и мест встройки в группе «Виджеты»', () => {
        for (const code of APP_WIDGET_CODES) {
            for (const key of [
                widgetUrlSettingKey(code),
                widgetTitleSettingKey(code),
                widgetPlacesSettingKey(code),
            ]) {
                expect(isVendorSettingKey(key)).toBe(true);
                const setting = vendorSettingOf(key as VendorSettingKey);
                expect(setting.group).toBe('widgets');
                expect(setting.secret).toBe(false);
            }
        }
        expect(WIDGET_SETTING_KEYS).toHaveLength(APP_WIDGET_CODES.length * 3);
    });

    it('название: от 1 до 100 знаков', () => {
        const validate = vendorSettingOf(
            'MARKETPLACE_WIDGET_TITLE_EVENT_SALES',
        ).validate!;
        expect(validate('ОП Звонки')).toBeNull();
        expect(validate('я'.repeat(100))).toBeNull();
        expect(validate('я'.repeat(101))).toContain('не длиннее 100');
        expect(validate('   ')).toContain('не может быть пустым');
    });

    it('места: коды через запятую, хотя бы один, без повторов', () => {
        const validate = vendorSettingOf(
            'MARKETPLACE_WIDGET_PLACES_EVENT_SALES',
        ).validate!;
        expect(validate('CRM_DEAL_DETAIL_TAB, LEFT_MENU')).toBeNull();
        expect(validate('CRM_DEAL_DETAIL_TAB,')).toBeNull();
        expect(validate(' , ')).toContain('хотя бы одно место');
        expect(validate('crm_deal_detail_tab')).toContain(
            'не похоже на код места',
        );
        expect(validate('1_TAB')).toContain('не похоже на код места');
        expect(validate('LEFT_MENU, LEFT_MENU')).toBe(
            'Место «LEFT_MENU» указано дважды',
        );
        expect(parseWidgetPlaces('A_B ,C')).toEqual({
            ok: true,
            places: ['A_B', 'C'],
        });
    });

    it('места списком: то же правило, запятая внутри кода — ошибка', () => {
        expect(parseWidgetPlaceList([' A_B ', 'C'])).toEqual({
            ok: true,
            places: ['A_B', 'C'],
        });
        expect(parseWidgetPlaceList([]).ok).toBe(false);
        expect(parseWidgetPlaceList(['C', 'C'])).toEqual({
            ok: false,
            reason: 'Место «C» указано дважды',
        });
        expect(parseWidgetPlaceList(['A_B,C']).ok).toBe(false);
    });

    it('подсказки ведут на страницу виджетов', () => {
        for (const key of WIDGET_SETTING_KEYS) {
            expect(vendorSettingOf(key).howTo).toContain(
                '«Подключение» → «Виджеты приложения»',
            );
        }
        expect(VENDOR_SETTING_GROUP_INFO.widgets.description).toContain(
            '«Подключение» → «Виджеты приложения»',
        );
    });

    it('подсказка мест: места по умолчанию с русскими названиями и что нажать после смены', () => {
        const places = vendorSettingOf('MARKETPLACE_WIDGET_PLACES_KONSTRUCTOR');
        expect(places.howTo).toContain(
            'CRM_DEAL_DETAIL_TAB — вкладка в карточке сделки',
        );
        expect(places.howTo).toContain('LEFT_MENU — пункт в левом меню');
        // Весь справочник — на странице виджетов, в подсказке его нет.
        expect(places.howTo).not.toContain('TASK_VIEW_SIDEBAR');
        expect(places.howTo).not.toContain('CRM_LEAD_DETAIL_TAB');
        expect(places.howTo).toContain('«Обновить виджеты»');
        expect(places.howTo).toContain('«Переустановить виджеты»');
        expect(
            vendorSettingOf('MARKETPLACE_WIDGET_TITLE_KONSTRUCTOR').howTo,
        ).toContain('«Переустановить виджеты»');
    });
});

/** Ссылка на чат поддержки для клиентов: кнопка в шапке «Отчёта». */
describe('реестр: ссылка на чат поддержки', () => {
    it('в группе поддержки, не секрет, без значения по умолчанию, с понятным описанием', () => {
        const setting = vendorSettingOf('SUPPORT_CHAT_URL');
        expect(isVendorSettingKey('SUPPORT_CHAT_URL')).toBe(true);
        expect(setting.group).toBe('support');
        expect(setting.label).toBe('Ссылка на чат поддержки для клиентов');
        expect(setting.secret).toBe(false);
        expect(setting.defaultValue).toBeUndefined();
        expect(setting.example).toBe(
            'https://april-dev.bitrix24.ru/online/support',
        );
        expect(setting.description).toContain('Пусто — кнопки нет');
        expect(setting.howTo).toContain('с https://');
        expect(VENDOR_SECRET_KEYS).not.toContain('SUPPORT_CHAT_URL');
    });

    it('группа поддержки упоминает чат клиентов; проверка — полный http(s)-адрес', () => {
        expect(VENDOR_SETTING_GROUP_INFO.support.description).toContain(
            'ссылка на чат поддержки',
        );
        const validate = vendorSettingOf('SUPPORT_CHAT_URL').validate!;
        expect(
            validate('https://april-dev.bitrix24.ru/online/support'),
        ).toBeNull();
        expect(validate('http://chat.example.ru/support')).toBeNull();
        expect(validate('april-dev.bitrix24.ru/online/support')).toContain(
            'https://',
        );
        expect(validate('ftp://chat.example.ru')).toContain('https://');
    });
});

/** Настройки шлюза модели переехали из env в админку (11.11.2026). */
describe('реестр: шлюз модели разборов', () => {
    it('своя группа сразу после ключей AI; свой запасной поставщик — среди ключей AI', () => {
        expect(VENDOR_SETTING_GROUPS.indexOf('llm-gateway')).toBe(
            VENDOR_SETTING_GROUPS.indexOf('ai-keys') + 1,
        );
        for (const key of LLM_GATEWAY_SETTING_KEYS) {
            expect(vendorSettingOf(key).group).toBe('llm-gateway');
        }
        for (const key of LLM_FALLBACK_SETTING_KEYS) {
            expect(vendorSettingOf(key).group).toBe('ai-keys');
        }
        // Внутри группы ключей AI свой поставщик идёт после Groq и Cloud.ru.
        const aiKeys = VENDOR_SETTINGS.filter(
            item => item.group === 'ai-keys',
        ).map(item => item.key);
        expect(aiKeys.slice(0, 2)).toEqual(['GROQ_API_KEY', 'CLOUDRU_API_KEY']);
    });

    it('у каждого числа: значение по умолчанию в диапазоне и оно же — пример в поле', () => {
        for (const [key, rule] of Object.entries(LLM_INTEGER_SETTING_RULES)) {
            expect(rule.defaultValue).toBeGreaterThanOrEqual(rule.min);
            expect(rule.defaultValue).toBeLessThanOrEqual(rule.max);
            expect(vendorSettingOf(key as LlmIntegerSettingKey).example).toBe(
                String(rule.defaultValue),
            );
            // Умолчание видно в админке («по умолчанию N»), а не «не задано».
            expect(
                vendorSettingOf(key as LlmIntegerSettingKey).defaultValue,
            ).toBe(String(rule.defaultValue));
        }
        expect(vendorSettingOf('LLM_FALLBACK_JSON_MODE').defaultValue).toBe(
            'json_schema',
        );
        // У ключей и адресов умолчания нет.
        expect(vendorSettingOf('LLM_FALLBACK_BASE_URL').defaultValue).toBe(
            undefined,
        );
    });

    it('проверка чисел в админке: целое в диапазоне, понятная ошибка по-русски', () => {
        const timeout = vendorSettingOf(
            'VIBECODE_ANALYSIS_TIMEOUT_MS',
        ).validate!;
        expect(timeout('300000')).toBeNull();
        expect(timeout('180 000')).toBeNull();
        expect(timeout('600000')).toBe(
            'Нужно целое число от 30 000 до 300 000',
        );
        expect(timeout('три минуты')).toContain('Нужно целое число');

        const perKey = vendorSettingOf(
            'LLM_VIBECODE_KEY_CONCURRENCY',
        ).validate!;
        expect(perKey('6')).toBeNull();
        expect(perKey('0')).toBe('Нужно целое число от 1 до 50');
        expect(perKey('2.5')).toContain('Нужно целое число');
    });

    it('режим JSON — только json_schema или json_object; адрес — полный https', () => {
        const mode = vendorSettingOf('LLM_FALLBACK_JSON_MODE').validate!;
        expect(mode('json_object')).toBeNull();
        expect(mode('json')).toBe('Допустимо: json_schema или json_object');

        const url = vendorSettingOf('LLM_FALLBACK_BASE_URL').validate!;
        expect(url('https://foundation-models.api.cloud.ru/v1')).toBeNull();
        expect(url('foundation-models.api.cloud.ru')).toContain('https://');
    });

    it('integerSettingValue: мусор — по умолчанию, вне диапазона — граница', () => {
        const rule = { min: 1, max: 10, defaultValue: 4 };
        expect(integerSettingValue(null, rule)).toBe(4);
        expect(integerSettingValue('abc', rule)).toBe(4);
        expect(integerSettingValue(' 7 ', rule)).toBe(7);
        expect(integerSettingValue('0', rule)).toBe(1);
        expect(integerSettingValue('99', rule)).toBe(10);
    });
});

/**
 * Модель Cloud.ru в админке (01.12.2026): прежняя модель по умолчанию ушла
 * из каталога, а имя задавалось только в env — запасной разбор молчал.
 */
describe('реестр: модель Cloud.ru', () => {
    it('в ключах AI сразу после ключа Cloud.ru, не секрет, умолчание и пример — живая модель', () => {
        const setting = vendorSettingOf('CLOUDRU_MODEL');
        expect(isVendorSettingKey('CLOUDRU_MODEL')).toBe(true);
        expect(setting.group).toBe('ai-keys');
        expect(setting.label).toBe('Модель Cloud.ru');
        expect(setting.secret).toBe(false);
        expect(VENDOR_SECRET_KEYS).not.toContain('CLOUDRU_MODEL');
        expect(setting.defaultValue).toBe('ai-sage/GigaChat3.5-432B-A28B');
        expect(setting.defaultValue).toBe(CLOUDRU_DEFAULT_MODEL);
        expect(setting.example).toBe(CLOUDRU_DEFAULT_MODEL);
        expect(setting.validate).toBeUndefined();

        const aiKeys = VENDOR_SETTINGS.filter(
            item => item.group === 'ai-keys',
        ).map(item => item.key);
        expect(aiKeys.indexOf('CLOUDRU_MODEL')).toBe(
            aiKeys.indexOf('CLOUDRU_API_KEY') + 1,
        );
    });

    it('подсказки: где взять имя модели; ключ не обещает модель «cloudru» и не называет Qwen', () => {
        const model = vendorSettingOf('CLOUDRU_MODEL');
        expect(model.description).toContain('«Ключ Cloud.ru»');
        expect(model.description).toContain('модель по умолчанию');
        expect(model.howTo).toContain('«Использовать»');
        expect(model.howTo).toContain('«Данные остаются в РФ»');
        expect(model.howTo).toContain('выкладка не нужна');

        const key = vendorSettingOf('CLOUDRU_API_KEY');
        expect(key.description).toContain('«Модель Cloud.ru»');
        expect(key.description).not.toContain('Также модель «cloudru»');
        expect(key.description).toContain('только из окружения сервера');
        for (const item of VENDOR_SETTINGS) {
            expect(`${item.description} ${item.howTo}`).not.toContain('Qwen');
            expect(item.example).not.toContain('Qwen');
        }
        expect(vendorSettingOf('LLM_FALLBACK_MODEL').example).toBe(
            CLOUDRU_DEFAULT_MODEL,
        );
    });
});

describe('envOnlyReader', () => {
    it('читает env, пустое и пробелы — null, getMany собирает набор', async () => {
        const reader = envOnlyReader(
            key => ({ A: ' a ', B: '   ' })[key as 'A' | 'B'],
        );
        expect(await reader.get('A')).toBe('a');
        expect(await reader.get('B')).toBeNull();
        expect(await reader.getMany(['A', 'B', 'C'])).toEqual({
            A: 'a',
            B: null,
            C: null,
        });
    });
});

/** Цена минуты Яндекса для расхода на распознавание (13.11.2026). */
describe('реестр: цена распознавания', () => {
    it('цена минуты Яндекса — в группе разборов, по умолчанию 60 копеек, проверка диапазона', () => {
        const rule =
            TRANSCRIPTION_SPEND_SETTING_RULES.YANDEX_STT_KOPECKS_PER_MINUTE;
        const setting = vendorSettingOf('YANDEX_STT_KOPECKS_PER_MINUTE');
        expect(setting.group).toBe('llm-gateway');
        expect(setting.secret).toBe(false);
        expect(setting.defaultValue).toBe(String(rule.defaultValue));
        expect(rule.defaultValue).toBe(60);
        expect(setting.validate?.('15')).toBeNull();
        expect(setting.validate?.('0')).toContain('Нужно целое число');
        expect(integerSettingValue('мусор', rule)).toBe(60);
        expect(integerSettingValue('15', rule)).toBe(15);
    });

    /** 08.12.2026: Cloud.ru платный — 36,6 копейки за минуту, цена дробная. */
    it('цена минуты Cloud.ru — рядом с Яндексом, по умолчанию 36,6 копейки, дробь через запятую или точку', () => {
        const rule =
            TRANSCRIPTION_SPEND_SETTING_RULES.CLOUDRU_WHISPER_KOPECKS_PER_MINUTE;
        const setting = vendorSettingOf('CLOUDRU_WHISPER_KOPECKS_PER_MINUTE');
        expect(setting.group).toBe('llm-gateway');
        expect(setting.secret).toBe(false);
        expect(rule.defaultValue).toBe(36.6);
        expect(decimalSettingValue(setting.defaultValue, rule)).toBe(36.6);
        for (const value of ['36,6', '36.6', '40', '0,01', '1 000,25']) {
            expect(setting.validate?.(value)).toBeNull();
        }
        for (const value of ['0', '36,666', '-5', 'дорого', '36,6,1']) {
            expect(setting.validate?.(value)).toContain('Нужно число от 0,01');
        }
        expect(decimalSettingValue('мусор', rule)).toBe(36.6);
        expect(decimalSettingValue(' 12,5 ', rule)).toBe(12.5);
        expect(decimalSettingValue('0', rule)).toBe(0.01);
        expect(decimalSettingValue('999999', rule)).toBe(100_000);
    });
});

/** Cloud.ru — третий запас распознавания за Groq (08.12.2026). */
describe('реестр: облачное распознавание', () => {
    it('порядок облаков: среди ключей AI, по умолчанию Groq и за ним Cloud.ru, только допустимые значения', () => {
        const setting = vendorSettingOf('TRANSCRIPTION_CLOUD_WHISPER_ORDER');
        expect(setting.group).toBe('ai-keys');
        expect(setting.secret).toBe(false);
        expect(setting.defaultValue).toBe('groq,cloudru');
        for (const value of [
            'groq,cloudru',
            'cloudru,groq',
            'groq',
            'cloudru',
        ]) {
            expect(setting.validate?.(value)).toBeNull();
        }
        expect(setting.validate?.('yandex')).toContain('Допустимо');
    });

    it('модель распознавания Cloud.ru: не секрет, по умолчанию whisper-large-v3', () => {
        const setting = vendorSettingOf('CLOUDRU_WHISPER_MODEL');
        expect(setting.group).toBe('ai-keys');
        expect(setting.secret).toBe(false);
        expect(VENDOR_SECRET_KEYS).not.toContain('CLOUDRU_WHISPER_MODEL');
        expect(setting.defaultValue).toBe('openai/whisper-large-v3');
        expect(setting.validate).toBeUndefined();
    });
});
