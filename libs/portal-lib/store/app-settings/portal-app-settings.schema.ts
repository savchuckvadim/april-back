import { EVENT_TYPE_REGISTRY } from '@lib/portal-lib/pbx/event-type-registry';
import {
    getSalesBaseStageOrder,
    PBX_DEAL_SALES_BASE_STAGES,
} from '@lib/portal-lib/pbx-domain/portal-deal/sales/base/const/pbx-deal-sales-base-stages.const';
import { DEAL_SALES_BASE_STAGE_TITLES } from '@lib/portal-lib/hooks/catalog/lib/stage-titles';
import { APP_PARTS, APP_WIDGETS } from './lib/app-widgets.registry';
import {
    CALL_VIEW_DEFAULTS,
    CALL_VIEW_MODE_OPTIONS,
    CALL_VIEW_RECOMMENDATIONS_OPTIONS,
} from './lib/call-view.const';
import {
    DEAL_AUDIT_DIGEST_CHANNEL_OPTIONS,
    DEAL_AUDIT_DIGEST_DEFAULT_CHANNEL,
} from './lib/deal-audit-digest-channels.const';
import {
    DEAL_MOVEMENT_DEFAULT_NOTE_KIND,
    DEAL_MOVEMENT_NOTE_KIND_OPTIONS,
} from './lib/deal-movement-note-kinds.const';
import {
    DEAL_MOVEMENT_DEFAULT_DIGEST_MODE,
    DEAL_MOVEMENT_DEFAULT_DIGEST_WEEKDAY,
    DEAL_MOVEMENT_DIGEST_MODE_OPTIONS,
} from './lib/deal-movement-digest-modes.const';
import { PEOPLE_PART_SETTING_CODES } from './lib/people-part-settings.const';
import {
    dealMovementStatusQuoted,
    dealMovementStatusWord,
    type DealMovementStatusLabelCode,
} from './lib/deal-movement-status-titles.const';
import {
    PERIOD_DIGEST_DEFAULT_KINDS,
    PERIOD_DIGEST_KIND_OPTIONS,
} from './lib/period-digest-kinds.const';
import {
    REPORT_VIEW_COMMON_TAB_NAMES,
    REPORT_VIEW_TABS,
} from './lib/report-view.const';
import {
    REPORT_VIEW_LABEL_LIMITS,
    REPORT_VIEW_PLAN_COLUMN_OPTIONS,
} from './lib/report-view-labels.const';
import {
    REPORT_CLIENT_TYPE_COMMERCE_CODES,
    REPORT_VIEW_BREAKDOWN_LIMITS,
} from './lib/report-view-breakdowns.const';
import {
    REPORT_VIEW_QUICK_PERIODS_DEFAULT,
    REPORT_VIEW_TABLE_DEFAULTS,
    REPORT_VIEW_TABLE_HEADER_OPTIONS,
} from './lib/report-view-table.const';
import { DIGEST_REFRESH_INTERVAL } from './lib/digest-refresh.const';
import {
    KONSTRUCTOR_ALERT_LEVEL_DEFAULT,
    KONSTRUCTOR_ALERT_LEVEL_OPTIONS,
} from './lib/konstructor-alert-level.const';
import {
    REPORT_DAY_STORE_MODE,
    REPORT_DAY_STORE_MODE_OPTIONS,
    REPORT_DAY_STORE_TOP_UP_INTERVAL,
} from './lib/report-day-store.const';
import {
    REPORT_TASK_STORE_MODE,
    REPORT_TASK_STORE_MODE_OPTIONS,
    REPORT_TASK_STORE_REFRESH_INTERVAL,
} from './lib/report-task-store.const';
import {
    REPORT_SHEET_BACKFILL_DAYS_LIMITS,
    REPORT_SHEET_DEFAULTS,
} from './lib/report-sheet.const';
import {
    SUPPLY_REPORT_COMPANY_OPTIONS,
    SUPPLY_REPORT_HIDEABLE_OPTIONS,
    SUPPLY_REPORT_REQUIRED_DEFAULT,
    SUPPLY_REPORT_REQUIRED_MODE_DEFAULT,
    SUPPLY_REPORT_REQUIRED_MODE_OPTIONS,
    SUPPLY_REPORT_REQUIRED_OPTIONS,
} from './lib/supply-report-fields.const';
import { TRANSCRIPTION_CHUNKING_DEFAULTS } from './lib/transcription-chunking.const';
import { EVENT_TAG_LIMITS } from './lib/event-tags.const';
import {
    PORTAL_SOURCE,
    PORTAL_SOURCE_DEFAULT,
} from './lib/portal-source.const';

/** Статусы движения сделок словами — для описаний настроек. */
const DEAL_MOVEMENT_STATUS_LIST_TEXT = (
    [
        'moving',
        'stuck',
        'abandoned',
        'rolled_back',
        'at_risk',
    ] as const satisfies readonly DealMovementStatusLabelCode[]
)
    .map(dealMovementStatusWord)
    .join(', ');

/**
 * Перехват клиента: с какой стадии «ОП Основная» сделку коллеги НЕ забирать
 * (почти закрытая продажа). Пусто — защиты нет. Варианты — рабочие стадии
 * лестницы от «Переговоров» до «Поставки».
 */
// Не пустая строка: выбор в админке (Radix Select) пустое значение варианта
// не принимает — страница настроек падала (12.11.2026). Бэк читает любой
// код вне лестницы стадий как «защиты нет» (parseProtectFromStage).
export const REPORT_TAKEOVER_PROTECT_NONE = 'none' as const;
const REPORT_TAKEOVER_PROTECT_OPTIONS = [
    {
        code: REPORT_TAKEOVER_PROTECT_NONE,
        name: 'Без защиты — забирать на любой стадии',
    },
    ...PBX_DEAL_SALES_BASE_STAGES.filter(
        stage =>
            stage.order >= getSalesBaseStageOrder('sales_warm') &&
            stage.order <= getSalesBaseStageOrder('sales_supply'),
    ).map(stage => ({
        code: stage.code,
        name: `С «${DEAL_SALES_BASE_STAGE_TITLES[stage.code] ?? stage.code}» и дальше`,
    })),
];

/**
 * РЕЕСТР настроек placement-приложений — единственный источник правды:
 * какие приложения бывают, какие ключи к какому принадлежат, что ключ
 * означает (name/description для админки), тип значения и дефолт кода.
 *
 * БД (portal_app_settings) хранит app_code СТРОКОЙ и параметры JSON'ом —
 * новые приложения и ключи добавляются ТОЛЬКО здесь, без миграций.
 * Тотальная типизация: значения настроек выводятся из схемы, magic
 * strings исключены, автокомплит ключей и кодов везде.
 */

/** Коды placement-приложений (+ 'portal' — общие настройки портала). */
export enum EnumPortalAppCode {
    /** Общие настройки портала (версия продукта и т.п.). */
    portal = 'portal',
    /** Приложение отдела продаж (звонки/фрейм ОП). */
    sales = 'sales',
    /** KPI-отчётность продаж. */
    kpiSales = 'kpi-sales',
    /** Event-sales (Звонки: отчёты, заявки, хуки). */
    eventSales = 'event-sales',
    /** Конструктор документов. */
    konstructor = 'konstructor',
    /** Импорт статистики СКАП (крон-конвейер event-service). */
    skap = 'skap',
    /** Отдел сервиса: сервисные сигналы и расписания по сделкам. */
    eventService = 'event-service',
}

/** Runtime-массив кодов приложений — для @IsIn и Swagger enum. */
export const PORTAL_APP_CODES = Object.values(EnumPortalAppCode);

/** Тип значения настройки. */
export type PortalAppSettingType = 'boolean' | 'number' | 'string';

/** Значения `xo_start_base_deal_title`: как назвать новую основную сделку ХО. */
export const XO_START_BASE_DEAL_TITLE_MODE = {
    /** Название не задаём — Битрикс ставит «Сделка #N». */
    default: 'default',
    /** Название клиента: компания либо основная сделка запуска. */
    client: 'client',
} as const;

/**
 * Запуск ХО в режиме «клиент в работе → поставить работающему»
 * (`busy=assign`): ставить ли сотруднику вторую задачу, если по клиенту у
 * него уже есть открытая.
 */
export const XO_START_BUSY_DUPLICATE_TASK = {
    /** Ставить всегда. */
    always: 'always',
    /** Не ставить, если у него уже есть открытая задача «Холодный обзвон …» по клиенту. */
    skipXo: 'skip_xo',
    /** Не ставить, если у него есть любая открытая задача группы ОП по клиенту. */
    skipAny: 'skip_any',
} as const;
export type XoStartBusyDuplicateTask =
    (typeof XO_START_BUSY_DUPLICATE_TASK)[keyof typeof XO_START_BUSY_DUPLICATE_TASK];

/** Значение из хранилища → допустимый вариант; пусто или мусор — дефолт `skip_xo`. */
export const toXoStartBusyDuplicateTask = (
    raw: unknown,
): XoStartBusyDuplicateTask => {
    const values = Object.values(
        XO_START_BUSY_DUPLICATE_TASK,
    ) as readonly string[];
    const text = typeof raw === 'string' ? raw.trim() : '';
    return values.includes(text)
        ? (text as XoStartBusyDuplicateTask)
        : XO_START_BUSY_DUPLICATE_TASK.skipXo;
};

/**
 * Чем заполняется значение в админке вместо свободного ввода:
 * `bitrix-users` — Bitrix-id сотрудников портала через запятую (тип string),
 * `bitrix-user` — один Bitrix-id (тип number, 0 — никто),
 * `bitrix-groups` — Bitrix-id рабочих групп портала через запятую (тип
 * string): админка рисует выбор из живых групп (ручка `pbx-group-install`),
 * `bitrix-deal-fields` / `bitrix-company-fields` / `bitrix-lead-fields` —
 * имена пользовательских полей сущности портала (`UF_CRM_…`) через запятую
 * (тип string): админка рисует выбор из живых полей портала,
 * `bitrix-deal-stage` — ОДНА стадия воронки «ОП Основная» (`C97:UC_…`),
 * `bitrix-deal-stages` — НЕСКОЛЬКО таких стадий через запятую: админка
 * рисует выбор из живых стадий портала (ручка
 * `admin/portal/:id/deal-stages`).
 *
 * Единственное и множественное число в коде выбора различаются намеренно,
 * как у `bitrix-user` и `bitrix-users`: по нему админка решает, рисовать
 * один вариант или отметки. Множественный выбор в одиночной настройке
 * сохранил бы «C97:A,C97:B» одной строкой, а потребитель принял бы
 * это за один несуществующий код стадии и молча не сдвинул сделку.
 */
export const PORTAL_APP_SETTING_PICKS = [
    'bitrix-users',
    'bitrix-user',
    'bitrix-groups',
    'bitrix-deal-fields',
    'bitrix-company-fields',
    'bitrix-lead-fields',
    'bitrix-deal-stage',
    'bitrix-deal-stages',
] as const;
export type PortalAppSettingPick = (typeof PORTAL_APP_SETTING_PICKS)[number];

/**
 * Каким редактором админка правит строковое значение-JSON:
 * `json` — общий JSON-редактор (проверка разбора, форматирование),
 * `event-tags` — форма каталога признаков событий поверх того же JSON.
 * Тип значения остаётся `string`: потребители, кэш и хранение не меняются.
 * При сохранении непустое значение такой настройки обязано разбираться
 * как JSON (lib/app-setting-editor-value).
 */
export const PORTAL_APP_SETTING_EDITOR = {
    json: 'json',
    eventTags: 'event-tags',
} as const;
export type PortalAppSettingEditor =
    (typeof PORTAL_APP_SETTING_EDITOR)[keyof typeof PORTAL_APP_SETTING_EDITOR];
/** Runtime-массив видов редактора — для Swagger enum и проверок. */
export const PORTAL_APP_SETTING_EDITORS: readonly PortalAppSettingEditor[] =
    Object.values(PORTAL_APP_SETTING_EDITOR);

/** Вариант значения-списка: код уезжает в CSV, название — подпись. */
export interface PortalAppSettingOption {
    code: string;
    name: string;
}

/** Описатель одного ключа настроек (метаданные для админки + дефолт). */
export interface PortalAppSettingDescriptor<
    TType extends PortalAppSettingType = PortalAppSettingType,
    TDefault = unknown,
> {
    /** Ключ в JSON-колонке `settings` (snake_case, стабилен навсегда). */
    code: string;
    /** Название на русском — заголовок поля в админке. */
    name: string;
    /** Что означает и на что влияет — подсказка в админке. */
    description: string;
    type: TType;
    /** Дефолт кода: действует, пока на портале не задано своё значение. */
    default: TDefault;
    /**
     * Справочник значений: админка рисует выбор, а не свободный ввод.
     * Необязательное поле — остальные ключи реестра его не имеют и не
     * меняются от его появления.
     */
    options?: readonly PortalAppSettingOption[];
    /**
     * Значение — СПИСОК кодов через запятую (тип при этом `string`).
     * Админка рисует чекбоксы, потребитель разбирает CSV. Тип значения в
     * БД не меняется намеренно: реестр типов остаётся тремя скалярами, и
     * `getStoredAppSettingKeys` продолжает работать как работал.
     */
    isList?: boolean;
    /**
     * Значение — сотрудники портала: админка рисует выбор из списка
     * сотрудников (имя, должность, отдел), а не ввод цифр.
     */
    pick?: PortalAppSettingPick;
    /**
     * Значение — JSON строкой (тип `string`): админка рисует редактор
     * {@link PortalAppSettingEditor} вместо однострочного поля, а сервер
     * не сохраняет неразбираемый JSON.
     */
    editor?: PortalAppSettingEditor;
    /**
     * Ключ только для админки: публичные ручки чтения настроек (фреймы
     * event-sales, konstructor — без входа) его не отдают. Ставится на
     * ссылки и ID чужих ресурсов (Google-таблица клиента), ревью 21.12,
     * surface#0.
     */
    adminOnly?: boolean;
}

const setting = <TType extends PortalAppSettingType, TDefault>(
    descriptor: PortalAppSettingDescriptor<TType, TDefault>,
): PortalAppSettingDescriptor<TType, TDefault> => descriptor;

/** Схема: приложение → его ключи. Расширяется только здесь. */
export const PORTAL_APP_SETTINGS_SCHEMA = {
    [EnumPortalAppCode.portal]: {
        productVersion: setting({
            code: 'product_version',
            name: 'Версия продукта',
            description:
                'Версия комплекта приложений, установленного на портале — ' +
                'для отображения и совместимости фронтов.',
            type: 'string',
            default: '',
        }),
        // --- Приложение «April» на портале (локальное приложение Битрикс24,
        // решение владельца 07.11.2026). Читают PBXService.init (режим
        // авторизации бэкенда, кэш минута) и синхронизация привязок виджетов
        // в apps/pbx (только по admin-запросу — при установке виджеты не
        // ставятся). Реестр частей и виджетов — lib/app-widgets.registry.
        bitrixAuthMode: setting({
            code: 'bitrix_auth_mode',
            name: 'Приложение April: как бэкенд ходит в Битрикс24',
            description:
                'Вебхук — ключ портала из настроек (как у действующих ' +
                'порталов). Приложение — токен установленного приложения ' +
                'April с автоматическим обновлением (портал без вебхука). ' +
                'Автоматически — как было до 07.11.2026: токен приложения, ' +
                'если оно установлено, иначе вебхук. Установка приложения ' +
                'сама ставит «Вебхук» действующему порталу и «Приложение» ' +
                'новому, если здесь ещё ничего не выбрано. Переключение ' +
                'меняет права ВСЕХ фоновых задач и хуков портала — только ' +
                'осознанно.',
            type: 'string',
            default: 'auto',
            options: [
                { code: 'webhook', name: 'Вебхук портала' },
                { code: 'app', name: 'Приложение April (OAuth)' },
                {
                    code: 'auto',
                    name: 'Автоматически: приложение, если установлено',
                },
            ],
        }),
        // Уход со слепка Laravel (29.12.2026): читает PBXService.init, кэш
        // минута. Порталы переводятся по одному, возврат — тем же ключом.
        portalSource: setting({
            code: 'portal_source',
            name: 'Откуда серверы берут карту портала',
            description:
                'Карта портала — какому полю, стадии, смарт-процессу и ' +
                'списку Битрикс24 соответствует каждый наш код. «Laravel» — ' +
                'как раньше: со старого сервера, пробелы дополняются из ' +
                'нашей базы. «Своя сборка» — целиком из нашей базы, старый ' +
                'сервер не нужен. Перед переключением сверьте две карты: ' +
                'POST admin/portal-source-check/{portalId}. Переключение и ' +
                'возврат действуют в течение минуты.',
            type: 'string',
            default: PORTAL_SOURCE_DEFAULT,
            options: [
                { code: PORTAL_SOURCE.laravel, name: 'Laravel (как раньше)' },
                { code: PORTAL_SOURCE.own, name: 'Своя сборка из базы' },
            ],
        }),
        enabledParts: setting({
            code: 'enabled_parts',
            name: 'Приложение April: включённые части',
            description:
                'Какие части приложения подключены порталу по договору: ' +
                'отдел продаж, отдел сервиса. Кабинет клиента показывает ' +
                'только включённые части; настройки частей — на вкладках ' +
                'приложений.',
            type: 'string',
            default: '',
            isList: true,
            options: APP_PARTS,
        }),
        // Принадлежность сотрудников (этап 4 подключения, 25.12.2026): кто
        // из них ОП, ОС и ТМЦ. Ведётся галочками в разделе «Сотрудники».
        peoplePartOpUserIds: setting({
            code: PEOPLE_PART_SETTING_CODES.op,
            name: 'Сотрудники: отдел продаж (ОП)',
            description:
                'Кто на портале работает в отделе продаж: ID сотрудников ' +
                'Битрикс24 через запятую, «1, 42». Удобнее отмечать галочками ' +
                'в разделе портала «Сотрудники». Пусто — никто не отмечен.',
            type: 'string',
            default: '',
            pick: 'bitrix-users',
        }),
        peoplePartOsUserIds: setting({
            code: PEOPLE_PART_SETTING_CODES.os,
            name: 'Сотрудники: отдел сервиса (ОС)',
            description:
                'Кто на портале работает в отделе сервиса: ID сотрудников ' +
                'Битрикс24 через запятую, «1, 42». Удобнее отмечать галочками ' +
                'в разделе портала «Сотрудники». Пусто — никто не отмечен.',
            type: 'string',
            default: '',
            pick: 'bitrix-users',
        }),
        peoplePartTmcUserIds: setting({
            code: PEOPLE_PART_SETTING_CODES.tmc,
            name: 'Сотрудники: телемаркетинг (ТМЦ)',
            description:
                'Кто на портале работает в телемаркетинге: ID сотрудников ' +
                'Битрикс24 через запятую, «1, 42». Удобнее отмечать галочками ' +
                'в разделе портала «Сотрудники». Пусто — никто не отмечен.',
            type: 'string',
            default: '',
            pick: 'bitrix-users',
        }),
        appWidgets: setting({
            code: 'app_widgets',
            name: 'Приложение April: виджеты, которые должны стоять',
            description:
                'Список виджетов (встроек в карточки и меню Битрикса), ' +
                'которые ставит кнопка «Обновить виджеты» в разделе ' +
                'установок. При установке приложения виджеты НЕ ставятся. ' +
                'Пусто — наши привязки не ставятся и не снимаются; у ' +
                'действующих порталов виджеты стоят по-старому и список ' +
                'остаётся пустым до переезда.',
            type: 'string',
            default: '',
            isList: true,
            options: APP_WIDGETS,
        }),
        // Отметка сотрудника April в мастере подключения (этап 2, 25.12.2026):
        // у портала, заведённого вручную, поля и смарт-процессы ставились
        // мимо установки приложения, и проверить их по ней нельзя.
        entitiesInstalledManually: setting({
            code: 'entities_installed_manually',
            name: 'Поля и смарт-процессы установлены (отмечено вручную)',
            description:
                'Отметка для мастера подключения: на портале, заведённом ' +
                'вручную, поля, смарт-процессы и справочники April уже ' +
                'стоят. Ничего не устанавливает и на работу приложений не ' +
                'влияет — только показывает шаг сделанным. Ставится в ' +
                'разделе «Подключение» портала.',
            type: 'boolean',
            default: false,
        }),
        // --- Лимит запросов к Битриксу (разбор нагрузки 05.10.2026).
        // Читает PBXService.init (кэш минута) и передаёт ограничителю
        // запросов вместе с ключом портала (libs/bitrix/core/rate-limit).
        // Не задано — значения по умолчанию ограничителя (константы в
        // bitrix-rate-limiter.config; переменных окружения нет).
        bitrixRateLimitEnabled: setting({
            code: 'bitrix_rate_limit_enabled',
            name: 'Битрикс24: очередь запросов включена',
            description:
                'Очередь не даёт нашим приложениям превысить лимит запросов ' +
                'Битрикса и пропускает менеджеров вперёд фоновых задач. ' +
                'Выключать только на время разбора: без неё менеджеры ' +
                'получают ошибки «превышен лимит».',
            type: 'boolean',
            default: true,
        }),
        bitrixRatePlan: setting({
            code: 'bitrix_rate_plan',
            name: 'Битрикс24: тариф для лимита запросов',
            description:
                'От тарифа зависит, сколько запросов в секунду Битрикс ' +
                'принимает от наших приложений: энтерпрайз — больше, все ' +
                'остальные тарифы — обычный лимит.',
            type: 'string',
            default: 'regular',
            options: [
                {
                    code: 'regular',
                    name: 'Обычный: 2 запроса в секунду, запас 50',
                },
                {
                    code: 'enterprise',
                    name: 'Энтерпрайз: 5 запросов в секунду, запас 250',
                },
            ],
        }),
        bitrixBackgroundSharePercent: setting({
            code: 'bitrix_background_share_percent',
            name: 'Битрикс24: доля лимита для фоновых задач, %',
            description:
                'Сколько процентов запаса запросов могут занимать фоновые ' +
                'задачи (ночные проверки, отчёты, разбор звонков). Остальное ' +
                'всегда остаётся менеджерам. От 10 до 100; по умолчанию 60.',
            type: 'number',
            default: 60,
        }),
        bitrixInteractiveMaxWaitSec: setting({
            code: 'bitrix_interactive_max_wait_sec',
            name: 'Битрикс24: сколько ждёт запрос менеджера, с',
            description:
                'Если очередь запросов занята дольше, запрос менеджера ' +
                'уходит без очереди — человек не должен ждать вечно. ' +
                'По умолчанию 15, не больше 120.',
            type: 'number',
            default: 15,
        }),
        bitrixBackgroundMaxWaitSec: setting({
            code: 'bitrix_background_max_wait_sec',
            name: 'Битрикс24: сколько ждёт фоновая задача, с',
            description:
                'Фоновая задача ждёт свободного места в очереди не дольше ' +
                'этого времени и откладывается, а мимо очереди не идёт. ' +
                'По умолчанию 600, не больше 3600.',
            type: 'number',
            default: 600,
        }),
        // Место фона портала (план 22.12.2026, шаг 8): едет к ядру тем же
        // путём, что и лимит (PBXService.init → BitrixCore, libs/bitrix/core/lane).
        bitrixBackgroundLaneEnabled: setting({
            code: 'bitrix_background_lane_enabled',
            name: 'Битрикс24: тяжёлые фоновые запросы — строго по одному',
            description:
                'Пачки и списки фоновых задач всех наших приложений идут к ' +
                'порталу по одной и уступают менеджерам: пока идёт тяжёлый ' +
                'запрос человека, фон новый не начинает. Запрос менеджера и ' +
                'работа, которую он ждёт (отчёт, звонки, дайджест по ' +
                'кнопке), идут сразу. Фон ждёт своей очереди не дольше 10 ' +
                'минут, потом идёт без неё. Если Битрикс закрыл метод по ' +
                'лимиту времени, фон один раз ждёт его открытия (не дольше ' +
                '10 минут) и повторяет — на всех порталах, с настройкой и ' +
                'без. Настройка добавляет одно: пачка, где не выполнилась ни ' +
                'одна команда, а ждать нельзя (запрос менеджера, открытие ' +
                'дальше 10 минут), даёт отказ «повторите позже» вместо ' +
                'пустого ответа. По умолчанию выключено.',
            type: 'boolean',
            default: false,
        }),
        // --- Мониторинг линии поддержки (план 26.10.2026,
        // ai/tasks/2026-10-26-support-plan.md). Задаётся на портале, где
        // живёт открытая линия (april-dev); крон — в apps/bot, правила —
        // @lib/support. Telegram-бот и чат — в env приложения bot.
        supportMonitorEnabled: setting({
            code: 'support_monitor_enabled',
            name: 'Поддержка: следить за диалогами линии',
            description:
                'Раз в несколько минут бот смотрит открытую линию портала: ' +
                'новый диалог, клиент ждёт ответа — оповещение в колокольчик ' +
                'выбранным сотрудникам и в Telegram-чат поддержки.',
            type: 'boolean',
            default: false,
        }),
        supportMonitorDryRun: setting({
            code: 'support_monitor_dry_run',
            name: 'Поддержка: только считать, не оповещать',
            description:
                'Бот разбирает диалоги и пишет в журнал, что отправил бы, ' +
                'но никого не оповещает. Включено по умолчанию: сначала ' +
                'проверить на живой линии, потом выключить.',
            type: 'boolean',
            default: true,
        }),
        supportMonitorLineId: setting({
            code: 'support_monitor_line_id',
            name: 'Поддержка: номер открытой линии',
            description:
                'Номер линии в Битриксе (CONFIG_ID), а не название из ' +
                'интерфейса: «Поддержка Апрель» на april-dev — линия 9. ' +
                '0 — все линии портала.',
            type: 'number',
            default: 0,
        }),
        supportMonitorNotifyDomain: setting({
            code: 'support_monitor_notify_domain',
            name: 'Поддержка: портал для колокольчика',
            description:
                'Адрес портала, где сотрудники получают колокольчик, ' +
                'например april-garant.bitrix24.ru. Пусто — этот же портал.',
            type: 'string',
            default: '',
        }),
        supportMonitorNotifyUserIds: setting({
            code: 'support_monitor_notify_user_ids',
            name: 'Поддержка: кому колокольчик (ID на том портале)',
            description:
                'ID сотрудников через запятую на портале колокольчика. ' +
                'Пусто — колокольчик не отправляется, остаётся Telegram.',
            type: 'string',
            default: '',
            pick: 'bitrix-users',
        }),
        supportMonitorOperatorMap: setting({
            code: 'support_monitor_operator_map',
            name: 'Поддержка: оператор линии → сотрудник колокольчика',
            description:
                'Пары «ID оператора на портале линии: ID сотрудника на портале ' +
                'колокольчика» через запятую, например «135:77, 1:1». ' +
                'Напоминание «клиент ждёт» идёт только оператору, который взял ' +
                'диалог; новый диалог и срочный повтор — всем получателям. ' +
                'Пусто или оператор не сопоставлен — напоминание всем.',
            type: 'string',
            default: '',
        }),
        supportMonitorRemindMinutes: setting({
            code: 'support_monitor_remind_minutes',
            name: 'Поддержка: напомнить, если клиент ждёт, мин',
            description:
                'Сколько минут клиент ждёт ответа до первого напоминания. ' +
                'Отсчёт — от первого сообщения клиента, на которое ещё ' +
                'не ответили. По умолчанию 10.',
            type: 'number',
            default: 10,
        }),
        supportMonitorEscalateMinutes: setting({
            code: 'support_monitor_escalate_minutes',
            name: 'Поддержка: повторить тревогу, мин',
            description:
                'Сколько минут ожидания до повторного, срочного оповещения. ' +
                'Должно быть больше времени напоминания. По умолчанию 30.',
            type: 'number',
            default: 30,
        }),
        supportMonitorPollMinutes: setting({
            code: 'support_monitor_poll_minutes',
            name: 'Поддержка: как часто смотреть линию, мин',
            description:
                'Каждый просмотр — два запроса к Битриксу. Чем реже, тем ' +
                'позже приходят оповещения. По умолчанию 3, от 1 до 30.',
            type: 'number',
            default: 3,
        }),
        supportMonitorTelegramEnabled: setting({
            code: 'support_monitor_telegram_enabled',
            name: 'Поддержка: дублировать в Telegram-чат',
            description:
                'Все оповещения уходят и в Telegram-чат поддержки. Бот и ' +
                'чат задаёт разработчик в настройках сервера.',
            type: 'boolean',
            default: true,
        }),
    },
    [EnumPortalAppCode.sales]: {
        // --- Принудительная видимость в отчётах продаж (kpi-sales и др.).
        // Читает BxDepartmentStructureService (libs/bx-department) при
        // расчёте роли текущего пользователя: уровень из списка поднимает
        // структурный и никогда не понижает. Сотрудник вне структуры
        // продаж из списков group/department получает all (решение
        // владельца 05.09.2026). CSV Bitrix ID, парсер — parseUserIds.
        visibilityGroupUserIds: setting({
            code: 'visibility_group_user_ids',
            name: 'Видят свою группу (принудительно)',
            description:
                'Bitrix ID сотрудников через запятую: «32, 40, 1». ' +
                'Получают уровень «группа»: себя и свою группу, как ' +
                'руководитель группы, независимо от структуры. Без своей ' +
                'группы — уровень «отдел»; вне отдела продаж — «все». ' +
                'Пусто — только по структуре.',
            type: 'string',
            default: '',
            pick: 'bitrix-users',
        }),
        visibilityDepartmentUserIds: setting({
            code: 'visibility_department_user_ids',
            name: 'Видят свой отдел (принудительно)',
            description:
                'Bitrix ID сотрудников через запятую: «32, 40, 1». ' +
                'Получают уровень «отдел»: свой отдел продаж со всеми ' +
                'группами, как руководитель отдела, независимо от ' +
                'структуры. Вне отдела продаж — «все». Пусто — только по ' +
                'структуре.',
            type: 'string',
            default: '',
            pick: 'bitrix-users',
        }),
        visibilityAllUserIds: setting({
            code: 'visibility_all_user_ids',
            name: 'Видят всю структуру (принудительно)',
            description:
                'Bitrix ID сотрудников через запятую: «32, 40, 1». ' +
                'Получают уровень «все»: вся структура продаж (все отделы ' +
                'в мультирежиме), как руководитель направления. Пусто — ' +
                'только по структуре.',
            type: 'string',
            default: '',
            pick: 'bitrix-users',
        }),
    },
    [EnumPortalAppCode.kpiSales]: {
        // --- Видимость для рядовых сотрудников в KPI-отчёте (04.11.2026).
        // Читает BxDepartmentStructureService (libs/bx-department) ТОЛЬКО
        // по флагу запроса applyEmployeeDefault, который шлёт фронт
        // kpi-sales: остальные потребители структуры (режим руководителя и
        // права на дубли в «Звонках», AI-аналитика, конструктор) уровень по
        // умолчанию не получают. Коды options — значения EBxVisibilityLevel
        // (portal-lib не импортирует bx-department, спека сверяет).
        visibilityEmployeeDefault: setting({
            code: 'visibility_employee_default',
            name: 'KPI-отчёт: что видит рядовой сотрудник',
            description:
                'Уровень для всех сотрудников отделов продаж без роли ' +
                'руководителя: только себя (как раньше), свою группу, свой ' +
                'отдел или всю структуру продаж. Расширяет строки отчёта, ' +
                'фильтр сотрудников и дайджест; вкладка «Финансы», ' +
                'настройка планов, AI-витрина руководителя и кнопки ' +
                'руководителя не открываются. Без своей группы «группа» ' +
                'означает отдел; сотрудник вне отделов продаж остаётся при ' +
                'своих. Точечные списки блока «Отдел продаж» действуют как ' +
                'прежде. На «Звонки» и другие приложения не влияет.',
            type: 'string',
            default: 'own',
            options: [
                { code: 'own', name: 'Только себя' },
                { code: 'group', name: 'Свою группу' },
                { code: 'department', name: 'Свой отдел продаж' },
                { code: 'all', name: 'Всю структуру продаж' },
            ],
        }),
        // --- AI-аналитика ОП (apps/kpi-report-sales/ai-analytics, план
        // ai/tasks/ai-sales-analytics-plan.md). Флаги живут здесь, а не в
        // portal_ai_settings: тот рубильник включает КОНВЕЙЕР разбора
        // звонков (event-sales), а эти — ВИТРИНУ и рассылки поверх уже
        // накопленных разборов; их сочетание даёт режим kpi-only.
        aiAnalyticsEnabled: setting({
            code: 'ai_analytics_enabled',
            name: 'AI-аналитика ОП включена',
            description:
                'Вкладка AI-аналитики в KPI-отчёте и её ручки ' +
                '(settings/get, pulse, agenda, overview). Выключено — ' +
                'вкладка скрыта, фоновые джобы не ставятся.',
            type: 'boolean',
            default: false,
        }),
        aiAnalyticsAuditEnabled: setting({
            code: 'ai_analytics_audit_enabled',
            name: 'Аудит и калибровка данных AI-аналитики разрешены',
            description:
                'Разрешает считать аудит данных по этому порталу (Фаза 0 ' +
                'плана): админ-ручка POST admin/ai-analytics/audit и ' +
                'месячный снапшот 1-го числа читают transcriptions/ais ' +
                'портала и пишут отчёт в ais. Выключено — ручка отвечает ' +
                '403, крон портал пропускает. Не зависит от ' +
                'ai_analytics_enabled: аудит делается ДО включения витрины.',
            type: 'boolean',
            default: false,
        }),
        aiAnalyticsAlertsEnabled: setting({
            code: 'ai_analytics_alerts_enabled',
            name: 'Алерты РОПу в день звонка',
            description:
                'После разбора звонка с ошибкой менеджера РОПу уходит ' +
                'уведомление с цитатой и ссылкой — один раз на звонок. ' +
                'Ошибка — конфликт или нарушение регламента с цитатой, ' +
                'неотработанное возражение, презентация без выявленных ' +
                'потребностей или без «свойство — связка — выгода». ' +
                'Срочный приоритет коучинга сам по себе уведомления не даёт.',
            type: 'boolean',
            default: false,
        }),
        aiAnalyticsDigestEnabled: setting({
            code: 'ai_analytics_digest_enabled',
            name: 'Утренний разбор менеджерам',
            description:
                'В 08:00 по TZ портала каждому менеджеру — 1–3 его ' +
                'вчерашних звонка с худшими разделами и фразами «как ' +
                'лучше» (alternatives).',
            type: 'boolean',
            default: false,
        }),
        aiAnalyticsRopUserIds: setting({
            code: 'ai_analytics_rop_user_ids',
            name: 'Bitrix-id РОПов через запятую',
            description:
                'Получатели алертов и повестки недели (пн 08:30): ' +
                '«1, 42, 107». Пусто — алерты и повестка не отправляются. ' +
                'Разбор строки — parseUserIds.',
            type: 'string',
            default: '',
            pick: 'bitrix-users',
        }),
        aiAnalyticsCalendar: setting({
            code: 'ai_analytics_calendar',
            name:
                'JSON календаря: {"timeZone":"Europe/Moscow",' +
                '"holidays":["YYYY-MM-DD"],"workweek":[1,2,3,4,5]}',
            description:
                'Рабочий календарь для окон «5 рабочих дней», «вчера» и ' +
                'утренних рассылок: TZ портала, праздники датами ' +
                'YYYY-MM-DD, рабочие дни недели (1 — понедельник). Пусто ' +
                'или битый JSON — дефолт кода (Europe/Moscow, пн–пт, без ' +
                'праздников).',
            type: 'string',
            default: '',
            editor: 'json',
        }),
        // --- Решения владельца 07.09.2026 (план §14.5, анкета «А-ответы»
        // и «Дополнения»): видимость витрины, план дня, сводный дайджест,
        // пул порталов, эксперименты. Все дефолты выключают поведение.
        aiAnalyticsSelfViewEnabled: setting({
            code: 'ai_analytics_self_view_enabled',
            name: 'Менеджер видит витрину по себе',
            description:
                'Выключено (по умолчанию) — витрина AI-аналитики доступна ' +
                'только руководителям (headOf) и суперпользователю: менеджер ' +
                'без роли руководителя получает 403 на читающих ручках ' +
                '(pulse, agenda, overview, attention, by-type, feedback/list), ' +
                'фронт скрывает вкладку. Включено — менеджер видит только ' +
                'свои строки. На push-рассылки менеджеру не влияет.',
            type: 'boolean',
            default: false,
        }),
        aiAnalyticsDailyPlanEnabled: setting({
            code: 'ai_analytics_daily_plan_enabled',
            name: 'План дня менеджеру',
            description:
                'Блок «план дня» в утреннем дайджесте менеджера и ручка ' +
                'plan/daily (Фаза 2). Выключено — дайджест без плана дня, ' +
                'ручка отвечает 403.',
            type: 'boolean',
            default: false,
        }),
        aiAnalyticsDigestAllUserIds: setting({
            code: 'ai_analytics_digest_all_user_ids',
            name: 'Bitrix-id получателей сводного дайджеста через запятую',
            description:
                'Адресаты сводного утреннего дайджеста по ВСЕМ менеджерам ' +
                'портала (по отделам, до 3 звонков на менеджера, итог «кому ' +
                'что»): «1, 42, 107». Отправляется в 08:00 по TZ портала тем же ' +
                'кроном, что и личный дайджест, и НЕ зависит от ' +
                'ai_analytics_digest_enabled. Пусто — никому. Разбор строки — ' +
                'parseUserIds.',
            type: 'string',
            default: '',
            pick: 'bitrix-users',
        }),
        aiAnalyticsStyleOptOut: setting({
            code: 'ai_analytics_style_opt_out',
            name: 'Bitrix-id сотрудников, отказавшихся от профиля стиля',
            description:
                'Право сотрудника на отказ от профилирования (документ ' +
                'ai/tasks/ai-analytics-manager-style.md, §1.3): «1, 42, 107». ' +
                'Профиль стиля такому сотруднику не показывается никому — ' +
                'карточка приходит со статусом opt_out и текстом «профиль ' +
                'отключён по запросу сотрудника». Из нормы коллег (peers) ' +
                'чужих профилей его строки пока НЕ исключаются — это ' +
                'отдельная доработка ночного шага. Пусто — отказавшихся ' +
                'нет. Разбор строки — parseUserIds.',
            type: 'string',
            default: '',
        }),
        aiAnalyticsPoolOptIn: setting({
            code: 'ai_analytics_pool_opt_in',
            name: 'Согласие на обезличенный пул порталов',
            description:
                'Портал согласен передавать обезличенные агрегаты (нормы, ' +
                'сезонность, лаги; без транскриптов и имён) в общий пул ' +
                'порталов линейки. Выключено — одно-портальный режим. ' +
                'Включая, заполните дату согласия ai_analytics_pool_consent_at.',
            type: 'boolean',
            default: false,
        }),
        aiAnalyticsPoolConsentAt: setting({
            code: 'ai_analytics_pool_consent_at',
            name: 'Дата согласия на пул (ISO)',
            description:
                'Дата и время согласия клиента на участие в пуле в формате ' +
                'ISO 8601 («2026-09-07» или «2026-09-07T10:00:00+03:00»). ' +
                'Пусто — согласие не датировано (при включённом пуле — ' +
                'ошибка конфигурации).',
            type: 'string',
            default: '',
        }),
        aiAnalyticsExperimentsEnabled: setting({
            code: 'ai_analytics_experiments_enabled',
            name: 'Эксперименты на портале',
            description:
                'Вмешательства с измерением эффекта: «фокус недели» (Фаза 3), ' +
                'кроссовер коучинга и A/B скрипта (отдельный опт-ин Фазы 4). ' +
                'Выключено (по умолчанию) — система только наблюдает и ' +
                'советует.',
            type: 'boolean',
            default: false,
        }),
        // --- Отчёт собственнику за период (ai/tasks/2026-11-06-owner-period-report.md, §6):
        // выпуск во второй рабочий день месяца, PDF на Диск, личные сообщения.
        aiAnalyticsOwnerReportEnabled: setting({
            code: 'ai_analytics_owner_report_enabled',
            name: 'Отчёт собственнику: автоматический выпуск',
            description:
                'Во второй рабочий день месяца (09:05 по TZ портала) собирается ' +
                'отчёт за закрытый период, PDF кладётся на Диск, получателям ' +
                'уходят личные сообщения. Требует ai_analytics_enabled. ' +
                'Выключено — отчёт доступен только по запросу с витрины.',
            type: 'boolean',
            default: false,
        }),
        aiAnalyticsOwnerReportKinds: setting({
            code: 'ai_analytics_owner_report_kinds',
            name: 'Отчёт собственнику: виды периодов через запятую',
            description:
                'month — месяц, quarter — квартал, half_year — полугодие, year — ' +
                'год: «month, quarter». Квартал выпускается в январе, апреле, ' +
                'июле, октябре; полугодие — в январе и июле; год — в январе.',
            type: 'string',
            default: 'month',
        }),
        aiAnalyticsOwnerReportUserIds: setting({
            code: 'ai_analytics_owner_report_user_ids',
            name: 'Отчёт собственнику: Bitrix-id получателей через запятую',
            description:
                'Кому уходит личное сообщение с цифрами и ссылкой на PDF: ' +
                '«1, 42». Пусто — выпуск пропускается с причиной no-recipients. ' +
                'Разбор строки — parseUserIds.',
            type: 'string',
            default: '',
            pick: 'bitrix-users',
        }),
        aiAnalyticsOwnerReportDiskFolderId: setting({
            code: 'ai_analytics_owner_report_disk_folder_id',
            name: 'Отчёт собственнику: id папки на Диске',
            description:
                'Папка Диска портала для PDF выпусков. Пусто — хранилище ' +
                'приложения (как у недельного отчёта по звонкам).',
            type: 'string',
            default: '',
        }),
        aiAnalyticsOwnerReportDryRun: setting({
            code: 'ai_analytics_owner_report_dry_run',
            name: 'Отчёт собственнику: только считать',
            description:
                'Включено — отчёт собирается и PDF кладётся на Диск, но ' +
                'сообщения получателям не уходят; итог — в лог и Telegram ' +
                'вендора. Выключите после обкатки. На ручной «отправить себе» ' +
                'не действует.',
            type: 'boolean',
            default: true,
        }),
        // --- Фаза 2 (план ai/tasks/ai-sales-analytics-phase2-plan.md, §3.3):
        // решения ЛЮДЕЙ, которых нет ни в Bitrix, ни в разборах — уровни,
        // цели, отсутствия, определения событий, гиперпараметры модели,
        // журнал событий портала, потолки оценивания, гипотеза качества и
        // подтверждение ростера. Все ключи — JSON-СТРОКОЙ по образцу
        // ai_analytics_calendar: реестр настроек держит три скаляра
        // (boolean/number/string) и не превращается в дерево, а разбор
        // живёт чистыми функциями в libs/sales-ai-analytics/src/settings
        // (битый JSON → дефолт кода, без исключения). Дефолт у всех —
        // пустая строка: «портал ничего не решал» отличимо от «решил так».
        aiAnalyticsLevels: setting({
            code: 'ai_analytics_levels',
            name: 'JSON уровней менеджеров',
            description:
                'Массив [{"managerId":447,"level":"senior",' +
                '"since":"2025-03-01","source":"manual"}]: уровень назначает ' +
                'руководитель, since — начало стажа (не позже сегодня в TZ ' +
                'портала). Пусто — уровень подсказывается по стажу. Заменяет ' +
                'временную ais-запись ai-analytics-settings (Фаза 1b): пока ' +
                'ключ пуст, читается она.',
            type: 'string',
            default: '',
            editor: 'json',
        }),
        aiAnalyticsTargets: setting({
            code: 'ai_analytics_targets',
            name: 'JSON целей по уровням и переопределений по менеджерам',
            description:
                '{"byLevel":{"junior":{"sales":3,"presentationsMin":20,' +
                '"coldPerDay":40}},"overrides":{"447":5}}: цель продаж ' +
                'уровня в месяц, минимум презентаций обучения и дневной ' +
                'минимум холодных; overrides — личная цель менеджера ' +
                '(null — снять). Пусто — цель считается медианой полосы стажа.',
            type: 'string',
            default: '',
            editor: 'json',
        }),
        aiAnalyticsAbsences: setting({
            code: 'ai_analytics_absences',
            name: 'JSON отсутствий менеджеров',
            description:
                '{"447":[{"from":"2026-07-01","to":"2026-07-14",' +
                '"kind":"vacation"}]}: отпуска, больничные и обучение. ' +
                'Отрезки одного менеджера не пересекаются, from ≤ to. ' +
                'Экспозиция считается по календарю минус отсутствия, иначе ' +
                'отпуск выглядит как провал темпа.',
            type: 'string',
            default: '',
            editor: 'json',
        }),
        aiAnalyticsModelParams: setting({
            code: 'ai_analytics_model_params',
            name: 'JSON гиперпараметров модели (коды реестра)',
            description:
                '{"forget_lambda":0.85,"kappa_edge_early":100,' +
                '"norm_stratum":"tenure"}: переопределения портала для кодов ' +
                'реестра параметров (libs/sales-ai-analytics/src/params). ' +
                'Значение вне диапазона реестра или чужого типа не ' +
                'применяется — действует дефолт кода.',
            type: 'string',
            default: '',
            editor: 'json',
        }),
        aiAnalyticsManagerParams: setting({
            code: 'ai_analytics_manager_params',
            name: 'JSON параметров по менеджерам',
            description:
                '{"447":{"fteShare":0.5,"targetOverride":4,' +
                '"excludeFromNorms":true,"alertsMuted":false}}: ставка ' +
                '[0.25; 1], личная цель, исключение из норм отдела, ' +
                'глушение алертов, наставник, свой рабочий календарь. ' +
                'Слой менеджера сильнее полосы стажа и портала.',
            type: 'string',
            default: '',
            editor: 'json',
        }),
        aiAnalyticsDefinitions: setting({
            code: 'ai_analytics_definitions',
            name: 'JSON определений событий портала',
            description:
                'Что считается продуктивным звонком и презентацией, порог ' +
                'длительности по типам, вложенность счетов, стадии решения, ' +
                'рёбра воронки, слой нормы (tenure|level) и цвета «горячих». ' +
                'Смена определения рвёт сравнимость рядов: сохранение ' +
                'сдвигает comparableFrom вперёд.',
            type: 'string',
            default: '',
            editor: 'json',
        }),
        aiAnalyticsEvents: setting({
            code: 'ai_analytics_events',
            name: 'JSON журнала событий портала',
            description:
                '[{"date":"2026-09-05","kind":"script_change",' +
                '"note":"новый скрипт","source":"manual"}]: смена скрипта, ' +
                'рубрики, цены, приход новичка и автособытие разрыва ряда ' +
                'после смены определений. Журнал объясняет изломы трендов.',
            type: 'string',
            default: '',
            editor: 'json',
        }),
        aiAnalyticsScoring: setting({
            code: 'ai_analytics_scoring',
            name: 'JSON потолков оценивания и стоп-фраз',
            description:
                '{"caps":[{"ruleCode":"no_next_step","condition":' +
                '"nextStep.set = false","section":"CLOSING","maxScore":5,' +
                '"flag":"no_next_step"}],"stopWords":["как-то так"]}: не ' +
                'более 20 правил (maxScore 1–9) и 100 стоп-фраз. Меняет ' +
                'шкалу оценки — сохранение сдвигает comparableFrom.',
            type: 'string',
            default: '',
            editor: 'json',
        }),
        aiAnalyticsHypothesis: setting({
            code: 'ai_analytics_hypothesis',
            name: 'JSON гипотезы «качество → объём»',
            description:
                '{"pairs":[{"s":8,"n":30},{"s":5,"n":50}],' +
                '"since":"2026-09-08","author":"447"}: сколько презентаций ' +
                'нужно при качестве S. Не меньше двух пар, S ∈ [3; 10], ' +
                'n > 0. Без неё режим гипотезы недоступен и план считается ' +
                'только по объёму.',
            type: 'string',
            default: '',
            editor: 'json',
        }),
        aiAnalyticsRosterConfirmedAt: setting({
            code: 'ai_analytics_roster_confirmed_at',
            name: 'Дата подтверждения состава и уровней (YYYY-MM-DD)',
            description:
                'Руководитель подтвердил, что список менеджеров и их уровни ' +
                'верны. Дата не может быть в будущем. Учитывается только ' +
                'при roster_confirm_required = true; иначе ростер считается ' +
                'подтверждённым, если заполнен ai_analytics_levels.',
            type: 'string',
            default: '',
        }),
        // --- Вид KPI-отчёта: что скрыто и какие бейджи видны (страница
        // «Настройки отчёта»). Читают фронт kpi-sales и список разборов.
        reportViewTabsHidden: setting({
            code: 'report_view_tabs_hidden',
            name: 'Вид отчёта: скрытые вкладки',
            description:
                'Вкладки KPI-отчёта, которые не показываются никому на ' +
                'портале. Пусто — видны все вкладки, доступные по правам. ' +
                `Вкладки ${REPORT_VIEW_COMMON_TAB_NAMES} видят все ` +
                'сотрудники, поэтому хотя бы одна из них остаётся видимой: ' +
                'если скрыть все, «Все» всё равно покажется. Меняется на ' +
                'странице «Настройки отчёта» руководителем группы и выше.',
            type: 'string',
            default: '',
            isList: true,
            options: REPORT_VIEW_TABS.map(tab => ({
                code: tab.code,
                name: tab.name,
            })),
        }),
        reportViewChartsEnabled: setting({
            code: 'report_view_charts_enabled',
            name: 'Вид отчёта: показывать графики',
            description:
                'Выключено — графики в KPI-отчёте не показываются никому на ' +
                'портале, остаются таблицы. На телефоне графики скрыты всегда, ' +
                'независимо от настройки.',
            type: 'boolean',
            default: true,
        }),
        reportViewBadgesMain: setting({
            code: 'report_view_badges_main',
            name: 'Вид отчёта: основные бейджи списка разборов',
            description:
                'Какие бейджи-фильтры видны в списке «Разборы звонков» сразу: ' +
                'идентификаторы общих бейджей и пунктов методики (с приставкой ' +
                '«m:») через запятую, в порядке показа. Пусто — набор по ' +
                'умолчанию: основные из справочника и отмеченные в методике. ' +
                'Задаётся на странице «Настройки отчёта».',
            type: 'string',
            default: '',
        }),
        // Свои названия показателей и колонки планов в таблицах отчёта
        // (решение владельца 26.11.2026): данные отчёта не меняются,
        // названия подставляются при показе, связи — только по кодам.
        reportViewLabels: setting({
            code: 'report_view_labels',
            name: 'Вид отчёта: свои названия показателей',
            description:
                'JSON-объект «ключ показателя → своё название», например ' +
                '{"ev:presentation_plan":"Назначенная презентация",' +
                '"plan:calls_done":"План"}. Ключ: «ev:» и код события, ' +
                '«call:» и бакет звонков (all, 30, 60, 180, 300, 600), ' +
                '«plan:» и код планового показателя. Название — до ' +
                `${REPORT_VIEW_LABEL_LIMITS.nameLength} знаков, записей — до ` +
                `${REPORT_VIEW_LABEL_LIMITS.entries}. Пусто или битый JSON — ` +
                'свои названия не заданы. Задаётся на странице «Настройки ' +
                'отчёта».',
            type: 'string',
            default: '',
            editor: 'json',
        }),
        reportViewPlansEvents: setting({
            code: 'report_view_plans_events',
            name: 'Вид отчёта: колонки планов на «Все» и «События»',
            description:
                'Включено — перед показателем с настроенным планом встаёт ' +
                'колонка плана сотрудника на выбранный период, и в таблице, ' +
                'и в Excel (основные листы). Строки «— план» под ' +
                'сотрудниками в Excel тогда не выводятся.',
            type: 'boolean',
            default: false,
        }),
        reportViewPlansMerged: setting({
            code: 'report_view_plans_merged',
            name: 'Вид отчёта: колонки планов в «Объединённом отчёте»',
            description:
                'Включено — колонки планов перед показателями в таблице ' +
                'объединённого отчёта и в его Excel.',
            type: 'boolean',
            default: false,
        }),
        reportViewPlansCallings: setting({
            code: 'report_view_plans_callings',
            name: 'Вид отчёта: колонки планов на «Звонках»',
            description:
                'Включено — колонки планов перед бакетами звонков в таблице ' +
                'вкладки «Звонки». Только в интерфейсе: Excel вкладки ' +
                '«Звонки» выгружает таблицу событий.',
            type: 'boolean',
            default: false,
        }),
        // Эфирное время колонкой объединённого отчёта (alfacentr,
        // 28.12.2026): в их таблице план и факт эфира стоят за звонками.
        reportViewAirtimeMerged: setting({
            code: 'report_view_airtime_merged',
            name: 'Вид отчёта: эфирное время в «Объединённом отчёте»',
            description:
                'Включено — после звонков стоит колонка «Эфирное время» за ' +
                'выбранный период, в таблице и в Excel, а перед ней план, ' +
                'если он настроен и колонки планов объединённого отчёта ' +
                'включены. Видят те, кому доступен блок «Эфирное время» ' +
                'команды.',
            type: 'boolean',
            default: false,
        }),
        reportViewPlanColumnsHidden: setting({
            code: 'report_view_plan_columns_hidden',
            name: 'Вид отчёта: планы, которые не выводить колонкой',
            description:
                'Плановые показатели, чью колонку плана не показывать в ' +
                'таблицах отчёта, даже если колонки планов включены. Пусто — ' +
                'выводятся все включённые в настройках планов. Финансов и ' +
                'эфирного времени здесь нет: их факта в таблицах нет.',
            type: 'string',
            default: '',
            isList: true,
            options: REPORT_VIEW_PLAN_COLUMN_OPTIONS,
        }),
        // Планы по дням (решение владельца 15.12.2026): нормы, доля дня и
        // правки на дату — в нашей базе. Читает сервис планов kpi-report-sales
        // (apps/kpi-report-sales/src/plans/by-day). По умолчанию выключено.
        reportPlansByDay: setting({
            code: 'report_plans_by_day',
            name: 'KPI-отчёт: планы по дням',
            description:
                'Выключено (по умолчанию) — план сотрудника, как раньше, одно ' +
                'число в поле пользователя «План: …» на месяц, квартал или год, ' +
                'делится по календарным дням. Включено — план считается из норм ' +
                'в базе April: норма на день, неделю, месяц, квартал или год ' +
                '(для всех или для сотрудника, с даты), делится по рабочим дням ' +
                'графика портала, уменьшается долей дня сотрудника («не был», ' +
                '«полдня»), правка числа на дату важнее всего. При первом ' +
                'включении нынешние значения полей один раз переносятся в ' +
                'личные нормы «действует всегда»; сохранения старым окном ' +
                'планов (если нормы уже есть) идут журналом и становятся ' +
                'личными нормами — «последнее явное решение» с начала ' +
                'периода или с даты последней нормы в нём. План текущего ' +
                'месяца, квартала или года по нормам записывается обратно в ' +
                'поля пользователя (каждую ночь и после правок). Правят ' +
                'нормы и дни руководители — каждый в своих отделах.',
            type: 'boolean',
            default: false,
        }),
        // Показатели «К исполнению» (решение владельца 09.12.2026): что
        // стоит у сотрудника на выбранные дни по дате следующей
        // коммуникации. По умолчанию выключено — бэк эти колонки не считает.
        reportViewDueEnabled: setting({
            code: 'report_view_due_enabled',
            name: 'Вид отчёта: показатели «К исполнению»',
            description:
                'Включено — в таблице событий появляются колонки ' +
                '«К исполнению» (всего), «К исполнению: звонок», ' +
                '«К исполнению: заявка» и «К исполнению: презентация»: ' +
                'сколько дел у сотрудника назначено на выбранный период по ' +
                'дате следующей коммуникации — каждая запись с действием ' +
                '«план» или «перенос», у которой дата следующей коммуникации ' +
                'попадает в период; переносы тоже считаются, по клиентам ' +
                'записи не схлопываются, дата самой записи не учитывается. ' +
                'Выключено (по умолчанию) — колонок нет, и запросов в Битрикс ' +
                'ради них отчёт не делает. Меняется на странице «Настройки ' +
                'отчёта» руководителем группы и выше.',
            type: 'boolean',
            default: false,
        }),
        // Звонки по решению отдельными колонками «в т. ч.» (решение
        // владельца 09.12.2026): в «Звонке», «Плане» и «Результативных» они
        // остаются, сводные цифры не меняются. По умолчанию выключено.
        reportViewDecisionCalls: setting({
            code: 'report_view_decision_calls',
            name: 'Вид отчёта: звонки по решению отдельно',
            description:
                'Включено — в таблице событий после пары «Звонок» появляются ' +
                'колонки «План Звонок по решению» и «Звонок по решению»: ' +
                'сколько звонков по решению сотрудник запланировал и провёл ' +
                'за период (по дате записи, как «Звонок»). В «Звонке», ' +
                '«Плане» и «Результативных» они по-прежнему учитываются — ' +
                'сводные цифры не меняются. Вместе с колонками становится ' +
                'доступен плановый показатель «Звонки по решению». ' +
                'Выключено (по умолчанию) — колонок нет, и запросов в ' +
                'Битрикс ради них отчёт не делает. Меняется на странице ' +
                '«Настройки отчёта» руководителем группы и выше.',
            type: 'boolean',
            default: false,
        }),
        // Подколонки признаков события и разрез по типу клиента (отчёт
        // alfacentr, 10.12.2026): считаются только для выбранных
        // показателей, по умолчанию пусто — запросов ради них нет.
        reportViewTagColumns: setting({
            code: 'report_view_tag_columns',
            name: 'Вид отчёта: подколонки «в т. ч.» по признакам события',
            description:
                'JSON-массив «признак → показатели», например ' +
                '[{"tag":"law_forum","indicators":["presentation_done"]}]: ' +
                'вплотную за каждым выбранным показателем таблицы событий ' +
                'встаёт подколонка «в т. ч. <признак>» — сколько записей ' +
                'этого показателя отмечены признаком (поле записи KPI ' +
                '«Признаки события»). Признак — код из каталога признаков ' +
                'портала либо автоматический (taken_to_work — «Взят в ' +
                'работу»), показатель — код колонки событий. Признак, он же ' +
                'источник продажи: [{"tag":"law_forum","indicators":' +
                '["presentation_done","ev_success_done"]}] даёт две ' +
                'подколонки — «Презентация, в т. ч.» и «Продажа, в т. ч.». Не больше ' +
                `${REPORT_VIEW_BREAKDOWN_LIMITS.tagColumns} признаков и ` +
                `${REPORT_VIEW_BREAKDOWN_LIMITS.indicators} показателей у ` +
                'признака. Пусто (по умолчанию) — подколонок нет и запросов ' +
                'ради них отчёт не делает. Задаётся на странице «Настройки ' +
                'отчёта».',
            type: 'string',
            default: '',
            editor: 'json',
        }),
        reportViewClientTypeSplit: setting({
            code: 'report_view_client_type_split',
            name: 'Вид отчёта: разрез по типу клиента',
            description:
                'Коды показателей таблицы событий через запятую, у которых ' +
                'вплотную за показателем встают подколонки «бюджет», ' +
                '«коммерсы» и «прочие» — по типу клиента, записанному в ' +
                'запись KPI на момент события (Бюджетники, Коммерческие, ' +
                'остальные типы и не заданный). Можно указать и подколонку ' +
                'признака (код показателя, «__tag__» и код признака) — так ' +
                'собирается «Взял в работу: бюджет / коммерсы / всего». Не ' +
                `больше ${REPORT_VIEW_BREAKDOWN_LIMITS.clientTypeSplit} ` +
                'кодов. Пусто (по умолчанию) — разреза нет и запросов ради ' +
                'него отчёт не делает. Задаётся на странице «Настройки ' +
                'отчёта».',
            type: 'string',
            default: '',
        }),
        // Решение владельца 14.12.2026: на его порталах ИП, физлица и
        // адвокаты — коммерция.
        reportViewClientTypeCommerceMerge: setting({
            code: 'report_view_client_type_commerce_merge',
            name: 'Вид отчёта: ИП, физлица, адвокаты — в коммерцию',
            description:
                'Меняет подколонки разреза по типу клиента. Включено: ' +
                '«коммерсы» — Коммерческие, ИП, физлица и адвокаты, а вместо ' +
                '«прочих» — подколонка «тип не задан» (только запись без типа ' +
                'или с неизвестным типом: незаполненный тип не становится ' +
                'коммерцией молча). «Бюджет» и «всего» не меняются — сумма ' +
                'подколонок по-прежнему равна показателю. Выключено (по ' +
                'умолчанию) — «бюджет / коммерсы / прочие», как раньше. ' +
                'Действует, только если задан разрез по типу клиента.',
            type: 'boolean',
            default: false,
        }),
        // Просрочки по задачам группы обзвона (отчёт alfacentr, этап 4).
        reportViewTasksOverdue: setting({
            code: 'report_view_tasks_overdue',
            name: 'Вид отчёта: колонка «Просрочено (задачи)»',
            description:
                'Включено — в конце таблицы событий колонка «Просрочено ' +
                '(задачи)»: сколько задач группы обзвона портала со сроком в ' +
                'выбранном периоде сотрудник просрочил — закрыл позже срока ' +
                'или не закрыл до сих пор (задача «ждёт контроля» считается ' +
                'закрытой). Задачи вне группы обзвона не считаются. ' +
                'Выключено (по умолчанию) — колонки нет, и задачи отчёт не ' +
                'читает. Меняется на странице «Настройки отчёта».',
            type: 'boolean',
            default: false,
        }),
        // Автоматические признаки «Взят в работу» и «На решение» отдельными
        // колонками (решения владельца 17.12.2026, отчёт alfacentr).
        reportViewTakenToWork: setting({
            code: 'report_view_taken_to_work',
            name: 'Вид отчёта: колонки «Взято в работу»',
            description:
                'Включено — в конце таблицы событий колонки «Взято в ' +
                'работу», «Взято в работу: бюджет» и «Взято в работу: ' +
                'коммерсы»: сколько различных клиентов (компаний, без компании ' +
                '— лидов) у сотрудника за период с автоматическим признаком ' +
                '«Взят в работу» на любой записи KPI; две записи об одном ' +
                'клиенте — один клиент. Бюджет или коммерсы — по типу клиента ' +
                'его последней записи с признаком за период: клиент ровно в ' +
                'одной корзине, без типа — только во «всего». ' +
                'Вместе с колонками становится доступен плановый показатель ' +
                '«Взято в работу». Выключено (по умолчанию) — колонок нет, и ' +
                'запросов в Битрикс ради них отчёт не делает. Меняется на ' +
                'странице «Настройки отчёта».',
            type: 'boolean',
            default: false,
        }),
        reportViewTakenToWorkCommerceTypes: setting({
            code: 'report_view_taken_to_work_commerce_types',
            name: 'Вид отчёта: «Взято в работу» — какие типы клиента коммерция',
            description:
                'Коды «Тип Клиента» через запятую, которые колонка «Взято в ' +
                'работу: коммерсы» считает коммерцией: commerc — ' +
                'Коммерческие, ip — ИП, fiz — физлица, layer — адвокаты. ' +
                '«Бюджет» — всегда Бюджетники (state). Запись без типа ' +
                'входит только во «всего». По умолчанию — все четыре.',
            type: 'string',
            default: REPORT_CLIENT_TYPE_COMMERCE_CODES.join(','),
        }),
        reportViewSentToDecision: setting({
            code: 'report_view_sent_to_decision',
            name: 'Вид отчёта: колонка «На решение»',
            description:
                'Включено — в конце таблицы событий колонка «На решение»: ' +
                'сколько различных сделок у сотрудника за период с ' +
                'автоматическим признаком «На решение» — первый «Звонок по ' +
                'решению», который он назначил по сделке с момента её ' +
                'последней «Доработки». Вместе с колонкой становится ' +
                'доступен плановый показатель «На решение». Выключено (по ' +
                'умолчанию) — колонки нет, и запросов в Битрикс ради неё ' +
                'отчёт не делает. Меняется на странице «Настройки отчёта».',
            type: 'boolean',
            default: false,
        }),
        // Вид таблиц отчёта по умолчанию (решение владельца 15.12.2026): для
        // тех, кто не менял «Мою таблицу». Меняет только суперпользователь.
        reportViewTableGroups: setting({
            code: 'report_view_table_groups',
            name: 'Вид отчёта: группы колонок в шапке таблиц',
            description:
                'Вид таблиц по умолчанию для сотрудников, которые не меняли ' +
                'свою «Мою таблицу». Включено — над колонками строка групп ' +
                '(«Звонки по длительности», «Документы», «Итоги сделки» и ' +
                'т. п.). Выключено (по умолчанию) — шапка в одну строку, как ' +
                'до 15.12. Личный выбор сотрудника главнее. Меняет ' +
                'суперпользователь на странице «Настройки отчёта».',
            type: 'boolean',
            default: REPORT_VIEW_TABLE_DEFAULTS.groups,
        }),
        // Быстрые периоды в шапке отчёта (15.12.2026): только вид, кэш отчёта
        // не меняется. Меняет только суперпользователь.
        reportViewQuickPeriods: setting({
            code: 'report_view_quick_periods',
            name: 'Вид отчёта: быстрые периоды в шапке',
            description:
                'Включено — в шапке отчёта KPI кнопки «День / Неделя / Месяц» ' +
                'и стрелки листания периода. Выключено (по умолчанию) — шапка ' +
                'как до 15.12, период задаётся фильтром. Данные и кэш отчёта ' +
                'не меняются — только вид. Включается здесь, в настройках ' +
                'приложения портала.',
            type: 'boolean',
            default: REPORT_VIEW_QUICK_PERIODS_DEFAULT,
        }),
        reportViewTableHeader: setting({
            code: 'report_view_table_header',
            name: 'Вид отчёта: шапка таблиц',
            description:
                'Вид шапки таблиц по умолчанию для сотрудников, которые не ' +
                'меняли свою «Мою таблицу»: полные названия (по умолчанию, ' +
                'как раньше), короткие названия или иконки. Личный выбор ' +
                'сотрудника главнее. Меняет суперпользователь на странице ' +
                '«Настройки отчёта».',
            type: 'string',
            default: REPORT_VIEW_TABLE_DEFAULTS.header,
            options: REPORT_VIEW_TABLE_HEADER_OPTIONS,
        }),
        // Колонки таблицы событий по умолчанию (28.12.2026): для тех, кто не
        // выбирал колонки сам. Меняет только суперпользователь.
        reportViewColumns: setting({
            code: 'report_view_columns',
            name: 'Вид отчёта: колонки по умолчанию',
            description:
                'Коды колонок таблицы событий через запятую, которые видит ' +
                'сотрудник, не выбиравший колонки в фильтре отчёта. Пусто (по ' +
                'умолчанию) — видны все колонки. Личный выбор сотрудника ' +
                'главнее, пока набор не применили всем. Меняет ' +
                'суперпользователь на странице «Настройки отчёта».',
            type: 'string',
            default: '',
            isList: true,
        }),
        reportViewColumnsForAllAt: setting({
            code: 'report_view_columns_for_all_at',
            name: 'Вид отчёта: когда колонки применили всем',
            description:
                'Служебное: момент (ISO), когда на странице «Настройки отчёта» ' +
                'нажали «Применить всем». Личный выбор колонок, сделанный ' +
                'раньше, не действует; период и сотрудники в фильтре остаются. ' +
                'Очистить — личный выбор снова в силе.',
            type: 'string',
            default: '',
        }),
        reportViewUpdatedBy: setting({
            code: 'report_view_updated_by',
            name: 'Вид отчёта: кто менял последним',
            description:
                'Служебное: имя сотрудника, который последним сохранил ' +
                'настройки отчёта. Заполняется само при сохранении, руками ' +
                'не правится.',
            type: 'string',
            default: '',
        }),
        reportViewUpdatedAt: setting({
            code: 'report_view_updated_at',
            name: 'Вид отчёта: когда меняли',
            description:
                'Служебное: дата и время последнего сохранения настроек отчёта ' +
                '(ISO). Заполняется само.',
            type: 'string',
            default: '',
        }),
        // Хранилище показателей KPI по дням (решение владельца 14.12.2026):
        // копия записей списка «ОП KPI» в нашей базе, закрытые дни не
        // перечитываются. Этап 1а — наполнение и сверка; читают ночная задача
        // и воркер отчёта kpi-report-sales (apps/kpi-report-sales/src/day-store).
        reportDayStoreMode: setting({
            code: 'report_day_store_mode',
            name: 'KPI-отчёт: хранилище показателей по дням',
            description:
                'Выключено (по умолчанию) — хранилище не наполняется, отчёт ' +
                'считается из Битрикса как раньше. «Сверка» — ночью по местному ' +
                'времени портала: дочитка новых записей и правок, полная ' +
                'перечитка трёх прошлых дней (дни старше вчерашнего ' +
                'закрываются), догон пропущенных дней за 60 дней и самопроверка ' +
                'отчёта за вчера, неделю и месяц; кроме того, отчёт за период из ' +
                'закрытых дней после расчёта сверяется со счётом из хранилища ' +
                'отдельной задачей, расхождения «сотрудник × колонка» пишутся в ' +
                'журнал. Периоды, задевающие сегодня, не сверяются. «Отчёт из ' +
                'хранилища» — наполнение как у «Сверки», а числа KPI-отчёта, ' +
                'статистики звонков и эфирного времени (за прошедший период) ' +
                'берутся из хранилища, когда его дни готовы; не готовы или сбой ' +
                '— из Битрикса, как раньше. «Пересчитать» перечитывает дни ' +
                'периода в хранилище, а отчёт в этот раз считает из Битрикса. ' +
                'Историю загружает админка (раздел хранилища KPI по дням) или ' +
                'ночной догон по 10 дней.',
            type: 'string',
            default: REPORT_DAY_STORE_MODE.off,
            options: REPORT_DAY_STORE_MODE_OPTIONS,
        }),
        reportDayStoreTopUpIntervalMin: setting({
            code: 'report_day_store_top_up_interval_min',
            name: 'Хранилище: как часто подтягивать свежие записи в рабочее время, мин',
            description:
                'Работает при режиме «Отчёт из хранилища». В рабочее время ' +
                'портала (и за час до его начала) сервер сам подтягивает новые и ' +
                'исправленные записи «ОП KPI» не чаще, чем раз в указанное ' +
                'число минут, — отчёт тогда открывается быстро и не ждёт ' +
                'Битрикс. Допустимо от ' +
                `${REPORT_DAY_STORE_TOP_UP_INTERVAL.min} до ` +
                `${REPORT_DAY_STORE_TOP_UP_INTERVAL.max}; по умолчанию ` +
                `${REPORT_DAY_STORE_TOP_UP_INTERVAL.default}. 0 — по ` +
                'расписанию не подтягивать (останется подтяжка при открытии ' +
                'отчёта и ночная).',
            type: 'number',
            default: REPORT_DAY_STORE_TOP_UP_INTERVAL.default,
        }),
        // Задачи группы обзвона в нашей базе (решения владельца 18.12 и
        // 22.12.2026): только номера, сроки, даты и статусы — без названий
        // и описаний. Загружают и читают воркер и расписание kpi-report-sales
        // (apps/kpi-report-sales/src/task-store), состояние — админка.
        reportTaskStoreMode: setting({
            code: 'report_task_store_mode',
            name: 'KPI-отчёт: задачи группы обзвона в базе April',
            description:
                'Выключено (по умолчанию) — задачи в базу не загружаются, ' +
                '«Просрочено (задачи)» в отчёте, задачи дня в дайджесте и ' +
                '«Просрочено на конец дня» для Google-таблицы считаются ' +
                'перебором задач Битрикса, как раньше. «Сверка» — задачи ' +
                'группы обзвона загружаются в базу (первая загрузка и полная ' +
                'перечитка раз в неделю — ночью, каждую ночь — перечитка ' +
                'открытых задач, днём — дочитка изменившихся), числа ' +
                'считаются обоими способами, показываются числа из Битрикса, ' +
                'а расхождения пишутся в журнал. «Числа из базы» — загрузка ' +
                'как у «Сверки», а числа берутся из базы, когда она загружена ' +
                'и свежая; не готова или сбой — из Битрикса, как раньше. В ' +
                'базе только номера, сроки, даты и статусы задач — названий, ' +
                'описаний и привязок к CRM там нет.',
            type: 'string',
            default: REPORT_TASK_STORE_MODE.off,
            options: REPORT_TASK_STORE_MODE_OPTIONS,
        }),
        reportTaskStoreRefreshIntervalMin: setting({
            code: 'report_task_store_refresh_interval_min',
            name: 'Задачи в базе: как часто дочитывать в рабочее время и за час до начала, мин',
            description:
                'Работает, когда задачи группы обзвона загружаются в базу ' +
                '(режим не «Выключено»). В рабочее время портала и за час до ' +
                'его начала сервер сам дочитывает задачи, изменившиеся с ' +
                'прошлой дочитки, не чаще, чем раз в указанное число минут, — ' +
                'фоном, уступая запросам сотрудников. Чем реже, тем дольше ' +
                'отчёт и дайджест дочитывают изменения сами при открытии. ' +
                'Допустимо от ' +
                `${REPORT_TASK_STORE_REFRESH_INTERVAL.min} до ` +
                `${REPORT_TASK_STORE_REFRESH_INTERVAL.max}; по умолчанию ` +
                `${REPORT_TASK_STORE_REFRESH_INTERVAL.default}. Пусто или ` +
                'непонятное значение — по умолчанию.',
            type: 'number',
            default: REPORT_TASK_STORE_REFRESH_INTERVAL.default,
        }),
        // Запись KPI в Google-таблицу клиента (решение владельца 21.12.2026,
        // alfacentr: Дарья не заполняет свою таблицу руками). Пишем на НАШ
        // лист в ИХ файле, их листы не трогаем. Читают ночная запись и воркер
        // kpi-report-sales (apps/kpi-report-sales/src/kpi-sheet) и ручки
        // админки (@lib/kpi-sheet).
        reportSheetEnabled: setting({
            code: 'report_sheet_enabled',
            name: 'KPI-отчёт: запись в Google-таблицу клиента',
            description:
                'Включено — ночью (04:30 по местному времени портала, после ' +
                'ночной перечитки хранилища) на наш лист в таблице клиента ' +
                'записываются строки «дата × менеджер» за последние дни ' +
                '(сколько — в «Сколько прошлых дней перезаписывать»): звонки, ' +
                'эфир, события отчёта, планы дня и «Просрочено на конец дня». ' +
                'Строка без дублей: повтор обновляет её, а не дописывает. ' +
                'Числа берутся только из хранилища показателей по дням — у ' +
                'портала оно должно быть включено. Выключено (по умолчанию) — ' +
                'ничего не пишется; «Проверить доступ» и «Записать сейчас» в ' +
                'админке работают и без включения.',
            type: 'boolean',
            default: REPORT_SHEET_DEFAULTS.enabled,
        }),
        reportSheetSpreadsheet: setting({
            code: 'report_sheet_spreadsheet',
            name: 'Google-таблица: ссылка на файл клиента',
            description:
                'Ссылка на таблицу из адресной строки (…/spreadsheets/d/<ID>/…) ' +
                'или сам ID. Клиент выдаёт адресу служебной учётной записи ' +
                'April (показан в админке, раздел «Google-таблица») права ' +
                '«Редактор» на файл. ВНИМАНИЕ: не давать файлу доступ «все, у ' +
                'кого есть ссылка, — редактор»: такая ссылка — право на запись ' +
                'для любого, у кого она окажется. Ссылку отдаёт только админка ' +
                '(публичные ручки настроек её не показывают).',
            type: 'string',
            default: REPORT_SHEET_DEFAULTS.spreadsheet,
            adminOnly: true,
        }),
        reportSheetTab: setting({
            code: 'report_sheet_tab',
            name: 'Google-таблица: имя нашего листа',
            description:
                'Лист, на который пишет April; нет — создаётся при проверке ' +
                'доступа или первой записи (шапка, служебная строка кодов и ' +
                'колонка ключей скрыты). Листы клиента не трогаются. Пусто — ' +
                `«${REPORT_SHEET_DEFAULTS.tabName}».`,
            type: 'string',
            default: REPORT_SHEET_DEFAULTS.tabName,
            adminOnly: true,
        }),
        reportSheetTodayHourly: setting({
            code: 'report_sheet_today_hourly',
            name: 'Google-таблица: сегодняшние строки каждый час',
            description:
                'Включено — в рабочее время портала (график из календаря ' +
                'Битрикса) раз в час обновляются строки сегодняшнего дня ' +
                '(перед этим хранилище дочитывает сегодняшние записи). ' +
                '«Просрочено на конец дня» у сегодняшней строки пустое до ' +
                'ночи. Выключено (по умолчанию) — сегодняшний день пишется ' +
                'только ночью, вместе с прошлыми.',
            type: 'boolean',
            default: REPORT_SHEET_DEFAULTS.todayHourly,
        }),
        reportSheetBackfillDays: setting({
            code: 'report_sheet_backfill_days',
            name: 'Google-таблица: сколько прошлых дней перезаписывать',
            description:
                'Ночью перезаписываются дни от «сегодня минус N» по вчера ' +
                `включительно (поздние правки записей). От ${REPORT_SHEET_BACKFILL_DAYS_LIMITS.min} ` +
                `до ${REPORT_SHEET_BACKFILL_DAYS_LIMITS.max}; по умолчанию ` +
                `${REPORT_SHEET_DEFAULTS.backfillDays}. Пишутся только дни, ` +
                'готовые в хранилище.',
            type: 'number',
            default: REPORT_SHEET_DEFAULTS.backfillDays,
        }),
        // --- Дневной дайджест: задачи Битрикса рядом с «План CRM»
        // (12.12.2026, запрос garantservisvoronezh). Читает воркер дайджеста
        // (apps/kpi-report-sales/src/digest, DigestTasksSettingsReader) и
        // ручка списка kpi-report/digest/tasks.
        digestTasksEnabled: setting({
            code: 'digest_tasks_enabled',
            name: 'Дайджест: задачи Битрикса рядом с «План CRM»',
            description:
                'Включено — в дневном дайджесте у каждого сотрудника и в ' +
                'сводке четыре числа по задачам группы обзвона портала: «С ' +
                'утра» (стояли на день к началу рабочего дня), «Хоть раз за ' +
                'день», «Сейчас на день» и «Закрыто за день» с разбивкой по ' +
                'сроку; за каждым числом — список задач. Начало рабочего дня ' +
                '— по графику портала (календарь Битрикса), без графика — ' +
                '9:00. Выключено (по умолчанию) — чисел нет, и задачи дайджест ' +
                'не читает. Группа задач обзвона у портала не задана — задачи ' +
                'не считаются и при включённой настройке.',
            type: 'boolean',
            default: false,
        }),
        // Готовая копия сегодняшнего дайджеста (решение владельца 22.12.2026):
        // фоновое обновление читает DigestRefreshService (kpi-report-sales).
        digestRefreshIntervalMin: setting({
            code: 'digest_refresh_interval_min',
            name: 'Дайджест: обновлять готовую копию сегодняшнего дня в рабочее время, мин',
            description:
                'Работает при режиме хранилища «Отчёт из хранилища». В рабочее ' +
                'время портала (и за час до его начала) сервер сам пересобирает ' +
                'сегодняшний дайджест — записи, звонки, презентации, задачи и ' +
                'просроченные задачи — не чаще, чем раз в указанное число минут, ' +
                'и держит готовую копию: дайджест открывается сразу и показывает, ' +
                'на какое время цифры. Допустимо от ' +
                `${DIGEST_REFRESH_INTERVAL.min} до ${DIGEST_REFRESH_INTERVAL.max}; ` +
                `по умолчанию ${DIGEST_REFRESH_INTERVAL.default}. 0 — не ` +
                'обновлять по расписанию (останется сборка при открытии и ' +
                'кнопка «Пересчитать»).',
            type: 'number',
            default: DIGEST_REFRESH_INTERVAL.default,
        }),
        // --- Вид разбора звонка (страница звонка и список «Разборы
        // звонков»): что сервер убирает из ответа при показе. Дефолты — как
        // было до настройки; меняются там же, на странице «Настройки
        // отчёта» (кто и когда — общие report_view_updated_*). Разбор
        // `lib/call-view.const` (resolveCallViewSettings).
        callViewMode: setting({
            code: 'call_view_mode',
            name: 'Вид разбора: раскладка страницы звонка',
            description:
                'Полный разбор — как раньше. «От цели» — другая раскладка ' +
                'страницы звонка: разбор строится от цели звонка и пунктов ' +
                'методики. Данные разбора не меняются, меняется только показ.',
            type: 'string',
            default: CALL_VIEW_DEFAULTS.mode,
            options: CALL_VIEW_MODE_OPTIONS,
        }),
        callViewHideScores: setting({
            code: 'call_view_hide_scores',
            name: 'Вид разбора: скрыть оценки',
            description:
                'Включено — из страницы звонка и списка «Разборы звонков» ' +
                'убираются все числовые оценки: итоговая и взвешенная оценка ' +
                'с пояснением, соответствие скрипту, оценки разделов, баллы ' +
                'продвижения сделки, балл в пояснении к ошибке менеджера, ' +
                'оценки руководителей и бейджи «Оценка срезана» и «Слабо: ' +
                'раздел»; порядок и отбор по оценке в списке не действуют.',
            type: 'boolean',
            default: CALL_VIEW_DEFAULTS.hideScores,
        }),
        callViewHideBase: setting({
            code: 'call_view_hide_base',
            name: 'Вид разбора: скрыть общий разбор по разделам',
            description:
                'Включено — на странице звонка нет общего разбора по разделам ' +
                'разговора (приветствие, потребности, презентация и т. д.) и ' +
                'ошибки менеджера, выведенной из оценки раздела «Презентация», ' +
                'а в списке — бейджей «Слабо: раздел». Проверка по методике, ' +
                'итоги, возражения и расшифровка остаются.',
            type: 'boolean',
            default: CALL_VIEW_DEFAULTS.hideBase,
        }),
        callViewHideChecklists: setting({
            code: 'call_view_hide_checklists',
            name: 'Вид разбора: скрыть чек-листы «Хвост» и «5К»',
            description:
                'Включено — на странице звонка нет строк «Чек-лист ХВОСТ», ' +
                '«Чек-лист 5К» и «Сверка с отчётом менеджера» (она по этим ' +
                'чек-листам) и мест их пунктов в разговоре.',
            type: 'boolean',
            default: CALL_VIEW_DEFAULTS.hideChecklists,
        }),
        callViewRecommendations: setting({
            code: 'call_view_recommendations',
            name: 'Вид разбора: кому показывать рекомендации',
            description:
                'Рекомендации разбора: советы по звонку, что потренировать, ' +
                'советы и варианты фраз в разделах, пометка о срочности ' +
                'разбора с руководителем. «Всем» — как раньше. «Только ' +
                'руководителям» — рекомендации включает личная ссылка ' +
                'руководителя или суперпользователя: её выдают «Разборы ' +
                'звонков» и списки AI-аналитики («Внимание», «Повестка»), ' +
                'роль проверяется при открытии. По обычной ссылке (из сделки ' +
                'или карточки разбора) рекомендаций нет. «Никому» — не ' +
                'отдаются вовсе. Записано неизвестное значение — никому.',
            type: 'string',
            default: CALL_VIEW_DEFAULTS.recommendations,
            options: CALL_VIEW_RECOMMENDATIONS_OPTIONS,
        }),
        callViewSummaryNumber: setting({
            code: 'call_view_summary_number',
            name: 'Вид разбора: число в сводке методики',
            description:
                'Включено — как раньше: в сводке проверки по методике видно, ' +
                'сколько пунктов выполнено из скольких, и счёт связок ' +
                '«потребность — свойство — выгода». Выключено — чисел нет ' +
                '(и в пояснении к ошибке менеджера), статусы пунктов остаются.',
            type: 'boolean',
            default: CALL_VIEW_DEFAULTS.summaryNumber,
        }),
        // --- «Загрузка данных» (импорт базы клиентов, план
        // ai/tasks/kpi-sales-data-import-plan.md): бережность к порталу.
        // Читают проверка дублей (этап 2) и очередь записи (этап 3).
        dataImportBatchSize: setting({
            code: 'data_import_batch_size',
            name: 'Загрузка данных: команд в одной пачке',
            description:
                'Сколько команд уходит в Битрикс одним запросом при проверке ' +
                'дублей и записи загрузки. Меньше — бережнее к порталу, но ' +
                'дольше. От 1 до 50, по умолчанию 50.',
            type: 'number',
            default: 50,
        }),
        dataImportBatchPauseMs: setting({
            code: 'data_import_batch_pause_ms',
            name: 'Загрузка данных: пауза между пачками, мс',
            description:
                'Сколько ждать между запросами к Битриксу во время загрузки. ' +
                'Защищает портал от перегрузки: сотрудники продолжают работать ' +
                'во время загрузки. По умолчанию 3000 (3 секунды).',
            type: 'number',
            default: 3000,
        }),
        dataImportMaxParallel: setting({
            code: 'data_import_max_parallel',
            name: 'Загрузка данных: одновременных задач на портал',
            description:
                'Сколько проверок и загрузок портала идут одновременно; ' +
                'остальные ждут в очереди. По умолчанию 3.',
            type: 'number',
            default: 3,
        }),
        dataImportMaxRows: setting({
            code: 'data_import_max_rows',
            name: 'Загрузка данных: максимум строк в файле',
            description:
                'Файл длиннее не принимается — его просят разбить на части. ' +
                'По умолчанию 20 000.',
            type: 'number',
            default: 20000,
        }),
        // Карта полей загрузки: колонка → UF-поле компании или контакта
        // портала, когда у клиента уже есть своё поле (иначе — наше поле из
        // PortalModel). Править удобнее на странице админки «Импорт данных».
        // JSON-строкой по образцу ai_analytics_calendar; разбор —
        // parseImportFieldMapSetting (@lib/data-import), битое — пропуск.
        dataImportFieldMap: setting({
            code: 'data_import_field_map',
            name: 'Загрузка данных: карта полей (JSON колонка → поле компании или контакта)',
            description:
                'Объект {"колонка":"UF_CRM_…"}. Колонки: region (регион), ' +
                'segment (сегмент), listName (название списка строкой), ' +
                'listNameList (название списка в поле-список: нет варианта — ' +
                'добавляется), amount (сумма, поле «деньги»), source ' +
                '(источник), competitors (конкуренты, множественный список), ' +
                'competitorKit (комплект конкурента), competitorRaw (конкурент ' +
                'исходным текстом), inn, innPool; у контакта — contactAmount, ' +
                'contactCompetitors, contactCompetitorKit, contactCompetitorRaw ' +
                '(конкурент и сумма строки этого человека). Удобнее править на ' +
                'странице «Импорт данных». Не указано — наше поле, если ' +
                'установлено; поля нет на портале — колонка пропускается с ' +
                'предупреждением. Пример garantservisvoronezh: ' +
                '{"region":"UF_CRM_1791463469310","segment":' +
                '"UF_CRM_1791463492496","competitorRaw":"UF_CRM_1789653791",' +
                '"listName":"UF_CRM_6A69B5D541781","listNameList":' +
                '"UF_CRM_1612276108655"}.',
            type: 'string',
            default: '',
            editor: 'json',
        }),
    },
    [EnumPortalAppCode.eventSales]: {
        // --- Выключатель портального каталога анкет ПО ТИПУ СОБЫТИЯ.
        // Живёт в настройках, а не в каталоге, по трём причинам: (1) это
        // рубильник ПОДСИСТЕМЫ — он гасит и те анкеты, которые заведут
        // завтра, а в каталоге его пришлось бы дублировать в каждую
        // анкету; (2) настройки применяются за 5 минут кэша, каталог
        // пришлось бы пересобирать и ждать сверки хэша; (3) каталог
        // обязан оставаться описанием СОСТАВА — иначе на вопрос «почему
        // анкета не видна» появится два ответа в двух местах.
        questionnairesDisabledEventTypes: setting({
            code: 'questionnaires_disabled_event_types',
            name: 'Анкеты выключены для типов события',
            description:
                'Для выбранных типов события анкеты портального каталога ' +
                'не показываются и ответы по ним не принимаются. Пусто — ' +
                'анкеты работают везде.',
            // Список кодов через запятую: типы значений реестра остаются
            // тремя скалярами, а выбор рисуется по options.
            type: 'string',
            default: '',
            options: EVENT_TYPE_REGISTRY.map(({ code, name }) => ({
                code,
                name,
            })),
            isList: true,
        }),

        leadIntakeSlaEnabled: setting({
            code: 'lead_intake_sla_enabled',
            name: 'SLA принятия заявок',
            description:
                'Контроль «не принял заявку за N минут → передать другому ' +
                'и уведомить руководителя» (cron-страховка).',
            type: 'boolean',
            default: false,
        }),
        leadIntakeSlaMinutes: setting({
            code: 'lead_intake_sla_minutes',
            name: 'SLA: минут на принятие',
            description:
                'Через сколько минут непринятая заявка передаётся другому ' +
                'сотруднику отдела.',
            type: 'number',
            default: 60,
        }),
        leadIntakeSlaMaxTransfers: setting({
            code: 'lead_intake_sla_max_transfers',
            name: 'SLA: передач одной заявки за сутки',
            description:
                'Сколько раз одну и ту же непринятую работу можно передать ' +
                'по кругу за сутки. Дальше передача прекращается и ' +
                'руководителю уходит уведомление: если работу не приняли ' +
                'столько раз подряд, дело не в расписании. 0 — без лимита ' +
                '(не рекомендуется).',
            type: 'number',
            default: 3,
        }),
        leadIntakeSlaMaxPerRun: setting({
            code: 'lead_intake_sla_max_per_run',
            name: 'SLA: лидов за проход',
            description:
                'Максимум просроченных заявок, обрабатываемых за один ' +
                'проход крона (защита от лавины).',
            type: 'number',
            default: 30,
        }),

        // --- Страховка входа: заявка пришла, а хук назначения не долетел
        // (Битрикс вебхуки не повторяет). SLA такой лид не видит — он
        // никому не назначен, значит и не просрочен.
        //
        // ГДЕ крон ищет — задаётся не здесь, а сопоставлением стадии лида
        // «Очередь в ХО» (lead_xo_queue) в карточке портала: сопоставлена —
        // берём только из неё, не сопоставлена — окно создания ниже.
        leadIntakeRescueEnabled: setting({
            code: 'lead_intake_rescue_enabled',
            name: 'Страховка входа заявок',
            description:
                'Cron ищет лиды, по которым назначение не отработало (нет ни ' +
                'ответственного от хука, ни нашей сделки), и запускает по ним ' +
                'назначение повторно. Если стадия лида «Очередь в ХО» ' +
                'сопоставлена на портале — берёт ТОЛЬКО лиды из неё; если нет ' +
                '— свежие лиды в любой открытой стадии.',
            type: 'boolean',
            default: false,
        }),
        leadIntakeDepartmentAliases: setting({
            code: 'lead_intake_department_aliases',
            name: 'Отдел заявки: как читать «Отдел строка»',
            description:
                'Соответствие значения поля «Отдел строка» лида и отдела ' +
                'продаж, между парами — точка с запятой: ' +
                '«Питер=ОП САНКТ-ПЕТЕРБУРГ (ОП); Воронеж=ОП Воронеж (ОП); ' +
                'Ростов=Отдел продаж Ростов (ОП)». Справа можно указать ' +
                'Bitrix ID отдела вместо названия. Нужно, когда в лиде город ' +
                'написан коротко («Питер»), а отдел называется иначе: без ' +
                'соответствия заявка уходит в общий круг по всем ОП. Пусто — ' +
                'прежнее поведение (сравнение по вхождению названия).',
            type: 'string',
            default: '',
        }),
        leadIntakeInactiveDepartmentIds: setting({
            code: 'lead_intake_inactive_department_ids',
            name: 'Отделы неработающих сотрудников',
            description:
                'Bitrix ID отделов через запятую, где числятся уволенные с ' +
                'ещё живым аккаунтом («Не работающие сотрудники»). Их ' +
                'сотрудники не получают заявок ни по кругу, ни адресно: ' +
                'явный ответственный из такого отдела заменяется кругом ' +
                'своего отдела. Отделы с «не работающие»/«уволен» в ' +
                'названии находятся сами, здесь — дополнение.',
            type: 'string',
            default: '',
        }),
        leadIntakeRoundRobinExcludedUserIds: setting({
            code: 'lead_intake_round_robin_excluded_user_ids',
            name: 'Распределение по кругу: исключить сотрудников',
            description:
                'Bitrix ID сотрудников через запятую, которым круг не ' +
                'раздаёт заявки (стажёры, отпуск, особая роль). Касается ' +
                'только случайного распределения и передачи по SLA: ' +
                'адресно назначить такому сотруднику по-прежнему можно. ' +
                'Если исключены все кандидаты отдела — заявка всё равно ' +
                'уходит по кругу среди них, с предупреждением в истории.',
            type: 'string',
            default: '',
            pick: 'bitrix-users',
        }),
        leadIntakeRepeatJoinMode: setting({
            code: 'lead_intake_repeat_join_mode',
            name: 'Повторная заявка: присоединять к работе клиента',
            description:
                'Вход ищет клиента по номеру заявки, ИНН, телефону, почте и ' +
                'корпоративному домену почты. Ровно одна ОТКРЫТАЯ основная ' +
                'сделка — заявка присоединяется к ней (контакт и сделка не ' +
                'плодятся, ответственный — владелец сделки, сделка идёт в ' +
                '«Новая» и после принятия возвращается на прежнюю стадию). ' +
                'Открытых сделок несколько — заявка идёт в самую свежую, в ' +
                'остальные (до 10 самых свежих) пишется комментарий, их ' +
                'менеджерам и руководителям приходит уведомление. Контакты ' +
                'заявки переходят ответственному выбранной сделки, даже ' +
                'если они привязаны и к другим открытым сделкам клиента. ' +
                'off — как раньше; dry_run — только комментарий в таймлайн ' +
                'лида «присоединил бы…»; on — присоединять. Конвертацию и ' +
                'адресный ХО не затрагивает.',
            type: 'string',
            options: [
                { code: 'off', name: 'Выключено' },
                { code: 'dry_run', name: 'Холостой ход (только комментарий)' },
                { code: 'on', name: 'Присоединять' },
            ],
            default: 'off',
        }),
        leadIntakeRepeatExcludedEmailDomains: setting({
            code: 'lead_intake_repeat_excluded_email_domains',
            name: 'Повторная заявка: почтовые домены, которые не означают одного клиента',
            description:
                'Через запятую. Совпадение почты по такому домену не считается ' +
                'признаком одного клиента: общие домены холдингов, госструктур, ' +
                'провайдеров, свой домен компании. Поддомены тоже исключаются. ' +
                'Бесплатные почты (mail.ru, yandex.ru и т.п.), домен garant.ru и ' +
                'выдуманные адреса заявок из мессенджеров (…fict@…) не считаются ' +
                'признаком всегда. Совпадение адреса целиком работает как раньше.',
            type: 'string',
            default: '',
        }),
        leadIntakeSlaRepeatMultiplier: setting({
            code: 'lead_intake_sla_repeat_multiplier',
            name: 'SLA принятия: множитель для повторной заявки',
            description:
                'Присоединённая повторная заявка ждёт принятия дольше ' +
                'обычной: порог SLA умножается на это число (решение ' +
                'владельца 28.09.2026 — «не спешить забирать», сделка с ' +
                'историей уходит по кругу только после утроенного срока).',
            type: 'number',
            default: 3,
        }),
        leadIntakeRescueLookbackMinutes: setting({
            code: 'lead_intake_rescue_lookback_minutes',
            name: 'Страховка входа: глубина поиска (минут)',
            description:
                'Насколько давние лиды проверять. Больше — надёжнее после ' +
                'долгого простоя, но тяжелее выборка. Работает ТОЛЬКО когда ' +
                'стадия «Очередь в ХО» не сопоставлена: очередь разбирается ' +
                'целиком, без ограничений по датам.',
            type: 'number',
            default: 180,
        }),
        leadIntakeRescueMaxPerRun: setting({
            code: 'lead_intake_rescue_max_per_run',
            name: 'Страховка входа: лидов за проход',
            description:
                'Максимум лидов, дожимаемых за один проход крона. Очередь ' +
                'длиннее этого числа разбирается по частям, остаток уходит ' +
                'на следующий проход.',
            type: 'number',
            default: 20,
        }),
        leadIntakeRescueRequestsOnly: setting({
            code: 'lead_intake_rescue_requests_only',
            name: 'Страховка входа: только заявки',
            description:
                'Включено — дожимаются только распознанные заявки и входящие ' +
                'обращения. Выключено — любой свежий лид без назначения, ' +
                'включая заведённые вручную. НЕ применяется к стадии ' +
                '«Очередь в ХО»: что туда положил робот, то и разбираем.',
            type: 'boolean',
            default: true,
        }),

        // --- Дубли на входе: увидеть «этого клиента уже ведут» ДО первого
        // звонка менеджера. Проверка ставится один раз на лид (гейт —
        // маркер op_lead_is_duplicate_check).
        leadIntakeDuplicateCheckEnabled: setting({
            code: 'lead_intake_duplicate_check_enabled',
            name: 'Проверка дублей при назначении заявки',
            description:
                'При назначении входящей заявки автоматически ставить ' +
                'проверку на дубли: итог — комментарий в таймлайне лида и ' +
                'маркеры «проверено» / «есть дубль».',
            type: 'boolean',
            default: false,
        }),
        leadIntakeDuplicateCheckDeep: setting({
            code: 'lead_intake_duplicate_check_deep',
            name: 'Проверка дублей: глубокий поиск',
            description:
                'Включено — глубокий обход связей (точнее, но дороже по ' +
                'запросам к порталу). Выключено — быстрая проверка.',
            type: 'boolean',
            default: true,
        }),

        // --- Прошлое заявки в сделке: менеджер работает в сделке и в лид
        // не заходит, поэтому переписка и звонки должны быть видны там же.
        leadWorkCopyActivities: setting({
            code: 'lead_work_copy_activities',
            name: 'Переносить дела заявки в сделку',
            description:
                'При переводе лида в работу дела его таймлайна (письма, ' +
                'звонки) дополнительно привязываются к сделке. В лиде они ' +
                'остаются — это привязка, а не перенос.',
            type: 'boolean',
            default: false,
        }),
        leadWorkCopyActivitiesLimit: setting({
            code: 'lead_work_copy_activities_limit',
            name: 'Дел заявки к переносу',
            description:
                'Сколько последних дел привязывать. Битрикс допускает не ' +
                'более 100 привязок у одного дела.',
            type: 'number',
            default: 50,
        }),
        leadWorkOriginComment: setting({
            code: 'lead_work_origin_comment',
            name: 'Комментарий «создано из заявки»',
            description:
                'В таймлайн новой сделки писать комментарий со ссылкой на ' +
                'лид-первоисточник.',
            type: 'boolean',
            default: true,
        }),
        leadWorkLinkClient: setting({
            code: 'lead_work_link_client',
            name: 'Клиент из заявки',
            description:
                'При переводе лида в работу: у лида без компании и контакта ' +
                'создать контакт (телефоны и почта уезжают в него) и ' +
                'привязать его к сделке — звонки клиента станут видны в ' +
                'сделке. Лид при этом остаётся открытым.',
            type: 'boolean',
            default: false,
        }),
        leadClientCompanyDepartmentIds: setting({
            code: 'lead_client_company_department_ids',
            name: 'Отделы, где заявка становится компанией',
            description:
                'Bitrix ID отделов через запятую (подотделы входят). Лид ' +
                'сотрудника такого отдела, похожий на организацию, ' +
                'становится компанией, а не контактом; лид с одним ФИО — ' +
                'по-прежнему контактом. Пусто — всегда контакт.',
            type: 'string',
            default: '',
        }),

        // === Фич-флаги фронта «Звонки» ===============================
        // Переезд из хардкода по доменам (front:
        // apps/event-sales/modules/app/consts/domain-config.ts).
        //
        // ПРАВИЛО ДЕФОЛТА: `default` обязан совпадать с ОБЩИМ дефолтом
        // фронта (DEFAULT_CONFIG), а не со значением конкретного портала.
        // Значения приезжают ПОЛНЫМ набором (дефолты кода слиты с
        // сохранённым), поэтому разошедшийся дефолт молча меняет поведение
        // всех порталов, где ключ не задан (так и было у
        // with_presentation_animate: false здесь против true на фронте).
        //
        // «Портал не задавал» от «портал задал ровно столько же» фрейм
        // теперь отличает: рядом со значениями едет storedKeys — ключи,
        // реально лежащие в JSON портала (getStoredAppSettingKeys), и
        // применяет фрейм только их. Ключи, доменные значения которых
        // РАЗЛИЧАЮТСЯ по порталам (with_no_plan, with_no_reschedle,
        // with_post_fail, with_color_required — april-dev/gsirk; with_tm,
        // with_department_mode_toggle — gsr/april-dev;
        // with_check_presentation — alfacentr), портал задаёт здесь ЯВНО:
        // без строки в БД действует доменное значение фронта. Сверх того у
        // идентификаторов (task_group_id, boss_id) есть свой сентинел
        // 0 = «не задано» — он остаётся страховкой для старых фреймов.
        withNoPlan: setting({
            code: 'with_no_plan',
            name: 'Отправка без плана',
            description:
                'Разрешить отправлять отчёт без запланированного ' +
                'следующего события — всегда. Без флага фрейм даёт «Без ' +
                'плана», только когда у клиента больше одного открытого дела.',
            type: 'boolean',
            default: false,
        }),
        withNoReschedle: setting({
            code: 'with_no_reschedle',
            name: 'Перенос события',
            description:
                'Кнопка переноса события на другое время. СЕЙЧАС НЕ ' +
                'ДЕЙСТВУЕТ: текущий фрейм «Звонки» флаг не читает (его ' +
                'использовало старое приложение); перенос дела кнопкой ' +
                '«Не очень» работает без настройки.',
            type: 'boolean',
            default: false,
        }),
        withPostFail: setting({
            code: 'with_post_fail',
            name: 'Пост-отказная дата',
            description:
                'При статусе «Отказ» (кроме отчёта из лида) обязательна дата ' +
                'следующего звонка; пишется в поле сделки «ОП Дата звонка ' +
                'после отказа» (post_fail_date). Её читает реанимация ' +
                'отказников при включённом учёте даты после отказа. Та же ' +
                'дата уходит в компанию: «ОП Дата следующего звонка» и, если ' +
                'задано ниже, строковое поле и новый ответственный (как в ' +
                'старом приложении на gsirk).',
            type: 'boolean',
            default: false,
        }),
        postFailAssignUserId: setting({
            code: 'post_fail_assign_user_id',
            name: 'Пост-отказ: кому передать компанию',
            description:
                'Bitrix ID сотрудника, на которого после «Отказа» с датой ' +
                'следующего звонка переназначается компания (в старом ' +
                'приложении на gsirk — 251). 0 — не переназначать. Действует ' +
                'только при включённой «Пост-отказной дате».',
            type: 'number',
            default: 0,
            pick: 'bitrix-user',
        }),
        postFailCompanyDateTextField: setting({
            code: 'post_fail_company_date_text_field',
            name: 'Пост-отказ: строковое поле даты у компании',
            description:
                'Код UF-поля компании (например UF_CRM_1401340642), куда ' +
                'дата следующего звонка пишется текстом ДД.ММ.ГГГГ — старое ' +
                'строковое поле gsirk. Пусто — не писать. Дата-время при ' +
                'этом всегда пишется в pbx-поле «ОП Дата следующего звонка» ' +
                'компании.',
            type: 'string',
            default: '',
        }),
        withOpHistoryLegacy: setting({
            code: 'with_op_history_legacy',
            name: '«ОП Текущая история работы» как в старом приложении',
            description:
                'Поле op_history ведётся как в старом приложении на gsirk: ' +
                'только у компании (или лида, если отчёт из лида), запись ' +
                '«ДД.ММ.ГГГГ (Имя Фамилия) - комментарий» дописывается в ' +
                'конец через « | », у отказа — пометки «__ РЕЗЮМЕ __». Лимит ' +
                '4000 символов, срезаются самые старые записи. Холодный ' +
                'обзвон и «взять в работу» поле не трогают. Выключено — ' +
                'новый формат: дата со временем, новые записи в начало, во ' +
                'все сущности отчёта.',
            type: 'boolean',
            default: false,
        }),
        // --- Подстраховка согласования заявок ТМЦ на презентацию (крон
        // tmc-approval-rescue в event-report-tmc). Робот РПА зовёт ручку
        // tmc/presentation-approved; не дошёл вызов — утверждённая заявка
        // висит без презентации у менеджера. Крон читает утверждённые
        // элементы РПА и ставит то же согласование сам.
        tmcApprovalRescueEnabled: setting({
            code: 'tmc_approval_rescue_enabled',
            name: 'Подстраховка согласования заявок ТМЦ',
            description:
                'Крон раз в полчаса находит утверждённые заявки РПА «Заявка ' +
                'на презентацию», по которым презентация менеджеру не ' +
                'запланирована (робот бизнес-процесса не дозвонился до ' +
                'приложения), и планирует её сам — как согласование от ' +
                'робота. Уже обработанные заявки узнаёт по ТМЦ-сделке: у ' +
                'неё есть презентация того же менеджера на ту же дату.',
            type: 'boolean',
            default: false,
        }),
        tmcApprovalRescueDryRun: setting({
            code: 'tmc_approval_rescue_dry_run',
            name: 'Подстраховка согласования: холостой ход',
            description:
                'Кандидатов находим и пишем в лог, но презентации не ' +
                'планируем. Включить на первые дни после запуска, чтобы ' +
                'посмотреть, кого бы крон догнал.',
            type: 'boolean',
            default: false,
        }),
        tmcApprovalRescueStageCodes: setting({
            code: 'tmc_approval_rescue_stage_codes',
            name: 'Подстраховка согласования: стадии «утверждено»',
            description:
                'Коды стадий РПА через запятую, в которых заявка считается ' +
                'согласованной. По умолчанию rpa_pres_success — ' +
                '«Утверждено»; коды стадий — в каталоге РПА карточки портала.',
            type: 'string',
            default: 'rpa_pres_success',
        }),
        tmcApprovalRescueLookbackHours: setting({
            code: 'tmc_approval_rescue_lookback_hours',
            name: 'Подстраховка согласования: окно, часов',
            description:
                'Насколько давно заявка попала в стадию «утверждено», чтобы ' +
                'крон её ещё рассматривал. Старше — история, не трогаем.',
            type: 'number',
            default: 72,
        }),
        tmcApprovalRescueGraceMinutes: setting({
            code: 'tmc_approval_rescue_grace_minutes',
            name: 'Подстраховка согласования: пауза роботу, минут',
            description:
                'Сколько минут после утверждения крон даёт роботу ' +
                'бизнес-процесса самому дозвониться до приложения, прежде ' +
                'чем планировать презентацию за него.',
            type: 'number',
            default: 20,
        }),
        tmcApprovalRescueMaxPerRun: setting({
            code: 'tmc_approval_rescue_max_per_run',
            name: 'Подстраховка согласования: лимит за прогон',
            description:
                'Максимум заявок за один тик крона — защита от лавины ' +
                'презентаций после долгого простоя.',
            type: 'number',
            default: 20,
        }),
        // --- Присмотр за заявками ТМЦ (крон tmc-request-watch)
        tmcRequestWatchEnabled: setting({
            code: 'tmc_request_watch_enabled',
            name: 'Присмотр за заявками ТМЦ',
            description:
                'Крон раз в полчаса смотрит заявки РПА «Заявка на ' +
                'презентацию». Отклонённая — сделка ТМЦ уходит в «Перенос», ' +
                'сотруднику ТМЦ ставится задача на звонок с причиной. Ждёт ' +
                'больше рабочего дня или до презентации меньше трёх часов — ' +
                'напоминание тому, кто согласует, и сотруднику ТМЦ. ' +
                'Презентация у менеджера закончилась, а сделка ТМЦ осталась ' +
                'в «Презентация назначена» — переводится в итоговую стадию.',
            type: 'boolean',
            default: false,
        }),
        tmcRequestWatchDryRun: setting({
            code: 'tmc_request_watch_dry_run',
            name: 'Присмотр за заявками ТМЦ: холостой ход',
            description:
                'Заявки и сделки находим и пишем в лог, на портале ничего ' +
                'не меняем и никому не пишем. Выключить после проверки ' +
                'первых дней.',
            type: 'boolean',
            default: true,
        }),
        tmcRequestWatchLookbackHours: setting({
            code: 'tmc_request_watch_lookback_hours',
            name: 'Присмотр за заявками ТМЦ: окно отклонённых, часов',
            description:
                'Насколько давно заявку отклонили, чтобы крон её ещё ' +
                'обработал. Более старые не трогаем.',
            type: 'number',
            default: 72,
        }),
        tmcRequestWatchMaxPerRun: setting({
            code: 'tmc_request_watch_max_per_run',
            name: 'Присмотр за заявками ТМЦ: лимит за прогон',
            description:
                'Максимум действий каждого вида за один тик крона: ' +
                'отклонений, напоминаний и сделок по отдельности.',
            type: 'number',
            default: 20,
        }),
        withNoCall: setting({
            code: 'with_no_call',
            name: 'Недозвон',
            description:
                'Кнопка «Недозвон» в делах фрейма — отчёт без разговора. ' +
                'Без флага кнопки нет.',
            type: 'boolean',
            default: false,
        }),
        withLeadRequestPanel: setting({
            code: 'with_lead_request_panel',
            name: 'Карточка заявки (лида) на экране клиента',
            description:
                'Блок «Лид» с кнопками «Преобразовать в работу» и «Проверить ' +
                'на дубли», когда у клиента есть заявка. Выключить на ' +
                'порталах, где лиды не преобразуют (gsirk, 09.12.2026).',
            type: 'boolean',
            default: true,
        }),
        requireLeadMarksRequests: setting({
            code: 'require_lead_marks_requests',
            name: 'Статус заявок при продаже и отказе',
            description:
                'Продажа, отказ и «не ЦА» не отправляются, пока у связанных ' +
                'заявок (лидов с «Кодом партнёра») не отмечен статус, а у ' +
                '«не ЦА» — ещё и тип.',
            type: 'boolean',
            default: true,
        }),
        requireLeadMarksLeads: setting({
            code: 'require_lead_marks_leads',
            name: 'Статус обычных лидов при продаже и отказе',
            description:
                'То же для связанных лидов без «Кода партнёра» (холодные, ' +
                'звонки). Выключить там, где таких лидов много и они не ' +
                'разбираются (gsirk, 10.12.2026).',
            type: 'boolean',
            default: true,
        }),
        leadLinksRequestsOnly: setting({
            code: 'lead_links_requests_only',
            name: '«Связать с заявками» — только заявки',
            description:
                'В блоке связи новой задачи предлагаются только заявки ' +
                '(лиды с «Кодом партнёра»). Выключено — все открытые лиды ' +
                'клиента.',
            type: 'boolean',
            default: true,
        }),
        withTM: setting({
            code: 'with_tm',
            name: 'Режим ТМЦ',
            description:
                'Кнопка «В ТМЦ» на презентационных задачах, у которых есть ' +
                'связанная ТМЦ-сделка (режим ОП). СЕЙЧАС НЕ ДЕЙСТВУЕТ: ' +
                'ручка /pres/tmc-deals на бэке — заглушка, фрейм её не ' +
                'вызывает (BACKEND_SUPPORT_READY.tmcDeals = false).',
            type: 'boolean',
            default: false,
        }),
        withRecords: setting({
            code: 'with_records',
            name: 'Записи звонков',
            description:
                'Показывать записи звонков компании в форме отчёта. СЕЙЧАС ' +
                'НЕ ДЕЙСТВУЕТ: фрейм гасит записи, транскрибацию и AI общим ' +
                'гейтом ARE_CALLS_ENABLED = false, значение здесь ничего не ' +
                'меняет.',
            type: 'boolean',
            default: true,
        }),
        withTranscribation: setting({
            code: 'with_transcribation',
            name: 'Транскрибация',
            description:
                'Тексты звонков (расшифровки) в интерфейсе. СЕЙЧАС НЕ ' +
                'ДЕЙСТВУЕТ: фрейм гасит флаг общим гейтом ARE_CALLS_ENABLED = ' +
                'false. Разбор звонков для AI-аналитики от этого флага не ' +
                'зависит.',
            type: 'boolean',
            default: false,
        }),
        withAI: setting({
            code: 'with_ai',
            name: 'AI-анализ',
            description:
                'AI-разборы звонков в интерфейсе «Звонков». СЕЙЧАС НЕ ' +
                'ДЕЙСТВУЕТ: фрейм гасит флаг общим гейтом ARE_CALLS_ENABLED = ' +
                'false. AI-аналитика в KPI-отчёте включается отдельно ' +
                '(kpi-sales, ai_analytics_enabled).',
            type: 'boolean',
            default: false,
        }),
        withPresentationAnimate: setting({
            code: 'with_presentation_animate',
            name: 'Анимация презентации',
            description:
                'Анимированная кнопка «Проведена презентация» (эхо-кольца ' +
                'вокруг главного действия экрана). ВКЛЮЧЕНА по умолчанию — ' +
                'как и на фронте; выключать имеет смысл там, где презентаций ' +
                'не проводят.',
            type: 'boolean',
            // true, а не false: это общий дефолт фронта. С дефолтом false
            // настройка гасила анимацию на КАЖДОМ портале — фрейм не
            // отличает дефолт реестра от заданного значения и клал false
            // поверх своего true на любом старте.
            default: true,
        }),
        withColorRequired: setting({
            code: 'with_color_required',
            name: 'Обязательный «цвет» клиента',
            description:
                'При отчёте по клиенту с компанией отправка блокируется, ' +
                'пока прогноз (цвет) компании не обновлён в этой сессии.',
            type: 'boolean',
            default: false,
        }),
        withCheckPresentation: setting({
            code: 'with_check_presentation',
            name: 'Опросник после презентации',
            description:
                'Обязательный опросник (CheckPresentation) после ' +
                'проведённой презентации с результатом: «Хвост», «Итоги ' +
                'разговора», «Пять К»; ответы пишутся в поля опросника ' +
                '(op_presentation_xvost, op_presentation_5k и др.).',
            type: 'boolean',
            default: false,
        }),
        // --- Признаки событий и тип клиента (задача «Отчёт alfacentr»,
        // 10.12.2026): записи KPI и «ОП История» несут коды признаков и
        // тип клиента; отчёт KPI даёт по ним подколонки «в т. ч. …».
        // Разбор каталога — parseEventTags (lib/event-tags.const).
        eventTags: setting({
            code: 'event_tags',
            name: 'Признаки событий (JSON)',
            description:
                'Массив [{"code":"law_forum","title":"Юрфорум",' +
                '"types":["presentation"],"prefill":{"entity":"company",' +
                '"field":"UF_CRM_…","truthy":["1"]}}]: признаки, которые ' +
                'менеджер отмечает в отчёте. code — с буквы, строчная ' +
                'латиница и цифры, слова через одиночный «_», до ' +
                `${EVENT_TAG_LIMITS.codeLength} символов (пишется в записи ` +
                'KPI и «ОП История»), title — ' +
                'название в форме и отчёте, types — коды типов событий ' +
                '(пусто — все), prefill — отметить заранее по полю компании ' +
                '(truthy — значения поля, пусто — любое непустое). ' +
                `Записей — до ${EVENT_TAG_LIMITS.entries}. Пусто или битый ` +
                'JSON — признаков нет, блок в форме не показывается. ' +
                '«Взят в работу» ставит сервер сам — в каталог не писать. ' +
                'Источник продажи — запись с типом "sale" в types: ' +
                '{"code":"sale_src_xo","title":"ХО","types":["sale"]} — ' +
                'только источник (чипом в отчёте не показывается); ' +
                '{"code":"law_forum","title":"Юрфорум","types":' +
                '["presentation","sale"]} — и признак презентации, и ' +
                'источник. При продаже менеджер выбирает один или несколько ' +
                'источников; коды пишутся в запись «Продажа» и в поле ' +
                'основной сделки «Источник продажи».',
            type: 'string',
            default: '',
            editor: 'event-tags',
        }),
        // Рубильник автопризнаков по истории клиента (ревью 17.12.2026):
        // выключено — как до 17.12, история не читается.
        kpiHistorySignsEnabled: setting({
            code: 'kpi_history_signs_enabled',
            name: 'Автопризнаки по истории клиента',
            description:
                'Включено — при отчёте сервер читает историю клиента в ' +
                'списке «ОП KPI» (один короткий запрос) и ставит ' +
                'автоматические признаки «Взят в работу» по компании, новой ' +
                'для менеджера (см. «дней без записей»), и «На решение» на ' +
                'плане «Звонок по решению» — первом у менеджера по сделке ' +
                'после её доработки. Выключено (по умолчанию) — история не ' +
                'читается, «Взят в работу» ставится только по холодной ' +
                'работе и «Взять в работу» по лиду, «На решение» не ' +
                'ставится. Без поля «Признаки события» в списке KPI история ' +
                'не читается и при включённом. Прошлые записи не ' +
                'пересчитываются.',
            type: 'boolean',
            default: false,
        }),
        // «Взят в работу» по истории компании (решение владельца 17.12.2026):
        // компания новая для менеджера и тогда, когда по ней долго не было
        // ни одной записи KPI.
        takenToWorkPauseDays: setting({
            code: 'taken_to_work_pause_days',
            name: '«Взят в работу»: дней без записей',
            description:
                'При включённых автопризнаках по истории «Взят в работу» ' +
                'ставится на запись «состоялся» результативного отчёта по ' +
                'компании (звонок или проведённая презентация), в котором ' +
                'менеджер назначил следующий шаг, если компания для него ' +
                'новая. Считаются только состоявшиеся события (недозвоны, ' +
                'планы и переносы — нет). Компания в отказе (статус «Отказ» ' +
                'или последнее событие — отказ) новая всегда, и у того же ' +
                'менеджера. Иначе — только если у него самого не было ' +
                'событий по ней за это число дней, и при этом последнее ' +
                'событие по компании провёл другой сотрудник или по ней ' +
                'никто не работал столько дней. Так попеременная работа двух ' +
                'менеджеров не даёт признак снова и снова. 0 — оба условия ' +
                'с днями выключены: свои события не ограничивают, «давно без ' +
                'событий» не действует.',
            type: 'number',
            default: 90,
        }),
        requireClientType: setting({
            code: 'require_client_type',
            name: 'Обязательный «Тип клиента»',
            description:
                'При отчёте по клиенту с компанией (кроме недозвона) ' +
                'отправка ждёт выбранный тип клиента; выбрать можно прямо ' +
                'в окне «Осталось заполнить». Тип пишется в компанию и ' +
                'открытую сделку, а в записи KPI — снимком на момент отчёта.',
            type: 'boolean',
            default: false,
        }),
        // Источник продажи (решение владельца 21.12.2026): выбор одного
        // источника из каталога event_tags (группа sale_source) при продаже.
        requireSaleSource: setting({
            code: 'require_sale_source',
            name: 'Обязательный «Источник продажи»',
            description:
                'При отчёте о продаже (кроме постпродажи) отправка ждёт хотя ' +
                'бы один источник продажи — признак «Признаков событий» с ' +
                'типом «sale»; выбрать можно прямо в окне «Осталось ' +
                'заполнить». Источников в каталоге нет — не требуется. Коды ' +
                'источников пишутся в запись «Продажа» и в поле основной ' +
                'сделки «Источник продажи»; по ним «Финансы → Продажи» дают ' +
                'колонку и фильтр. Сервер отчёт без источника не отвергает — ' +
                'только отмечает в журнале.',
            type: 'boolean',
            default: false,
        }),
        withDepartmentModeToggle: setting({
            code: 'with_department_mode_toggle',
            name: 'Переключатель ОП/ТМЦ',
            description:
                'Тумблер режима отдела ОП/ТМЦ во фрейме. С флагом начальный ' +
                'режим берётся из сохранённого в браузере или по должности ' +
                'пользователя, без флага фрейм всегда в режиме ОП. От ' +
                'режима зависит план события (ТМЦ или ОП).',
            type: 'boolean',
            default: false,
        }),
        taskGroupId: setting({
            code: 'task_group_id',
            name: 'Группа задач обзвона',
            description:
                'Bitrix GROUP_ID группы задач обзвона. 0 = НЕ ЗАДАНО: ' +
                'действует значение по домену из фронтового конфига. ' +
                'Дефолт 1 был ловушкой — незаполненная настройка приезжала ' +
                'как настоящая единица и затирала рабочую группу портала, ' +
                'после чего дела «пропадали» (инцидент 27.08).',
            type: 'number',
            default: 0,
        }),
        bossId: setting({
            code: 'boss_id',
            name: 'Постановщик задач (руководитель)',
            description:
                'Bitrix ID руководителя — постановщик планируемых задач. ' +
                '0 = НЕ ЗАДАНО: действует значение по домену (та же ' +
                'ловушка ложного дефолта, что у группы задач).',
            type: 'number',
            default: 0,
        }),
        // === Чек-листы pbx-полей (каталог — данные фронта CallChecklist) ===
        withChecklistRefine: setting({
            code: 'checklist_refine_enabled',
            name: 'Чек-лист «Доработка»',
            description:
                'При планировании звонка «Доработка» менеджер обязан ' +
                'заполнить причину возражения (поле сделки «ОП Причина ' +
                'Отказа») — с показом текущего значения.',
            type: 'boolean',
            default: false,
        }),
        withRefineStageOnPlan: setting({
            code: 'refine_stage_on_plan_enabled',
            name: 'Стадия «Доработка» при планировании доработки',
            description:
                'Планирование события «Доработка» всегда переводит основную ' +
                'сделку на стадию «Доработка» — даже назад, с более поздней ' +
                'стадии («Клиент на решении», «Документы»). Единственное ' +
                'исключение из правила «стадию нельзя понизить». ВЫКЛЮЧЕНО ' +
                'по умолчанию: лестница берёт максимум из плана, отчёта и ' +
                'текущей стадии.',
            type: 'boolean',
            default: false,
        }),
        withChecklistPay: setting({
            code: 'checklist_pay_enabled',
            name: 'Чек-лист «Оплата»',
            description:
                'При планировании звонка «Оплата» показывать дату ' +
                'последнего выставления счёта (op_invoice_date, поле ' +
                'конструктора) и требовать её заполнить.',
            type: 'boolean',
            default: false,
        }),
        withChecklistDecision: setting({
            code: 'checklist_decision_enabled',
            name: 'Чек-лист «Клиент на решении»',
            description:
                'При планировании звонка по решению перед отправкой отчёта ' +
                'обязательны дата КП и дата звонка по решению; проект ' +
                'договора, счёт и плановая дата покупки — по желанию. ' +
                'Условие — планируемое событие, а не стадия сделки.',
            type: 'boolean',
            default: false,
        }),
        withChecklistSale: setting({
            code: 'checklist_sale_enabled',
            name: 'Чек-лист продажи',
            description:
                'Перед отправкой отчёта «Продажа» обязательны сумма сделки ' +
                '(OPPORTUNITY) и дата первой оплаты (first_pay_date).',
            type: 'boolean',
            default: false,
        }),
        withReportQuestions: setting({
            code: 'checklist_report_enabled',
            name: 'Вопросы при отчёте (по типу события)',
            description:
                'При отчёте по «Доработке», «Решению» и «Оплате» менеджер ' +
                'заполняет короткий набор вопросов: возражение клиента и его ' +
                'формулировка, исход решения с датой, обещанная дата оплаты. ' +
                'Ответы ложатся в поля клиента — по ним строятся отчёты, а не ' +
                'только текст комментария.',
            type: 'boolean',
            default: false,
        }),
        withTaskChecklist: setting({
            code: 'task_checklist_enabled',
            name: 'Чек-лист в задаче обзвона',
            description:
                'Планируемая задача создаётся с чек-листом («Презентация ' +
                'проведена», «Решение подтверждено», «Дата следующей ' +
                'коммуникации назначена», «Возражения зафиксированы» — ' +
                'состав зависит от типа события). При закрытии задачи ' +
                'отмеченные пункты попадают в историю карточки и в ' +
                'комментарий задачи. ВЫКЛЮЧЕНО по умолчанию: включение ' +
                'меняет вид задач у всех менеджеров портала.',
            type: 'boolean',
            default: false,
        }),
        withKonstructorSlider: setting({
            code: 'konstructor_slider_enabled',
            name: 'Кнопка карточки сделки (конструктор)',
            description:
                'В чек-листах решения/продажи показывать кнопку, открывающую ' +
                'слайдер карточки сделки — там таб «Гарант: Конструктор КП» ' +
                'с комплектами и ценами.',
            type: 'boolean',
            default: false,
        }),
        // === Облегчённое открытие (разбор нагрузки 05.10.2026) ===
        // Оба блока по умолчанию ВЫКЛЮЧЕНЫ: приложение открывают на каждый
        // звонок, а эти блоки на каждом открытии стоили серверу до десятка
        // запросов в Битрикс при лимите портала 2 запроса в секунду.
        withActionPrompts: setting({
            code: 'action_prompts_enabled',
            name: 'Подсказки внизу экрана',
            description:
                'Подсказки «Записать ИНН клиента?» и «Проверить пересечения ' +
                'глубже?» внизу экрана и автоматический поиск пересечений ' +
                'при каждом открытии приложения. Выключено — приложение ' +
                'открывается быстрее, а пересечения ищутся, когда менеджер ' +
                'сам открывает блок «Возможные пересечения».',
            type: 'boolean',
            default: false,
        }),
        withRelationStrips: setting({
            code: 'relation_strips_enabled',
            name: 'Полоски связанных сделок в карточках дел',
            description:
                'В карточках дел показывать полоски стадий других сделок ' +
                'клиента. Выключено — приложение открывается быстрее: ' +
                'сделки клиента не запрашиваются на каждом открытии. ' +
                'Стадия основной сделки в шапке видна в любом случае.',
            type: 'boolean',
            default: false,
        }),
        // === Политики полей карточки (event-report/field-policy) ===
        withCalculatedNextEvent: setting({
            code: 'calculated_next_event_enabled',
            name: 'Даты следующего события считать по делам клиента',
            description:
                '«ОП Дата Следующего звонка», «ОП Тема Следующего звонка» и ' +
                '«ОП Дата назначенной презентации» считаются по ВСЕМ открытым ' +
                'делам клиента, а не пишутся последним планом. Иначе отчёт, ' +
                'планирующий звонок на 7-е, ставит 7-е клиенту, у которого ' +
                'презентация назначена на 5-е, и стирает дату этой ' +
                'презентации. Работает только со сборками фрейма, которые ' +
                'присылают список открытых дел; старые сборки ведут себя ' +
                'по-прежнему независимо от настройки.',
            type: 'boolean',
            default: true,
        }),
        withFinalFieldsReset: setting({
            code: 'final_fields_reset_enabled',
            name: 'Финал обнуляет даты следующего события',
            description:
                'Продажа, отказ и «не ЦА» очищают даты и тему следующего ' +
                'события: работа с клиентом окончена, и оставшиеся даты ' +
                'вводят в заблуждение отчётность и обзвон. Выключать имеет ' +
                'смысл только там, где карточку после финала продолжают ' +
                'вести руками.',
            type: 'boolean',
            default: true,
        }),
        // === Реанимация отказников (sales-hooks/reject-revive) ===
        rejectReviveEnabled: setting({
            code: 'reject_revive_enabled',
            name: 'Реанимация отказников',
            description:
                'Крон возвращает отказные сделки основной воронки в работу: ' +
                'через интервал (или по дате звонка после отказа) ставится ' +
                'холодный звонок cold-call хуком. Перед включением установите ' +
                'поля post_fail_date / op_xo_revive_* на сделки.',
            type: 'boolean',
            default: false,
        }),
        rejectReviveIntervalDays: setting({
            code: 'reject_revive_interval_days',
            name: 'Реанимация: интервал (дней)',
            description:
                'Сколько дней сделка лежит в отказе до постановки холодного ' +
                'звонка (отсчёт от даты закрытия).',
            type: 'number',
            default: 120,
        }),
        rejectReviveAssignMode: setting({
            code: 'reject_revive_assign_mode',
            name: 'Реанимация: кому назначать',
            description:
                "'same' — тому же ответственному сделки; 'random' — " +
                'случайному активному менеджеру отдела продаж (при пустом ' +
                'отделе — фолбэк на того же).',
            type: 'string',
            default: 'same',
        }),
        rejectReviveMaxPerRun: setting({
            code: 'reject_revive_max_per_run',
            name: 'Реанимация: лимит за прогон',
            description:
                'Максимум сделок, обрабатываемых за один тик крона ' +
                '(досылка «недоехавших» входит в лимит).',
            type: 'number',
            default: 20,
        }),
        rejectReviveUsePostFailDate: setting({
            code: 'reject_revive_use_post_fail_date',
            name: 'Реанимация: учитывать дату после отказа',
            description:
                'Если у сделки заполнена «ОП Дата звонка после отказа» ' +
                '(post_fail_date) — она перебивает интервал: звонок ставится ' +
                'по ней.',
            type: 'boolean',
            default: false,
        }),
        rejectReviveResendAfterMinutes: setting({
            // Код оставлен прежним намеренно: значения уже сохранены на
            // порталах, а переименование ключа обнулило бы их. Смысл при
            // этом шире названия — порог ОБЩИЙ для всех ХО-кронов
            // (реанимация отказников, подстраховка лида/компании/сделки),
            // чтобы не держать в голове два разных числа.
            code: 'reject_revive_resend_after_minutes',
            name: 'Подстраховка ХО: порог досылки (минут)',
            description:
                'Через сколько минут элемент, «взятый в очередь» без ' +
                'отметки «хук отправлен», считается недоехавшим и ' +
                'досылается. Общий порог для реанимации отказников и ' +
                'подстраховки по лидам, компаниям и сделкам.',
            type: 'number',
            default: 120,
        }),
        // --- Запуск холодного обзвона: новые сделки ----------------------
        xoStartBotUserIds: setting({
            code: 'xo_start_bot_user_ids',
            name: 'Сотрудники-боты обзвона: работу забирает дозвонившийся',
            description:
                'Bitrix ID «сотрудников», на которых ставится холодный ' +
                'обзвон для автодозвона (например, «Бот Манго»), через ' +
                'запятую. Когда менеджер отчитывается в «Звонках» по ' +
                'клиенту, у которого открыта основная сделка бота, отчёт ' +
                'не заводит новую сделку, а забирает сделку бота: она, ' +
                'компания и контакты переходят менеджеру, стадия — по плану. ' +
                'Остальные открытые основные сделки ботов этого клиента ' +
                'закрываются в «Дубль» (стадии нет на портале — в «Не ' +
                'состоялась»), их сделки ХО — без результата, открытые ' +
                'задачи ботов по ним закрываются — иначе ' +
                'автодозвон звонил бы клиенту дальше. Сделки живых ' +
                'менеджеров по-прежнему не перехватываются. Пусто — ' +
                'перехвата нет.',
            type: 'string',
            default: '',
            pick: 'bitrix-users',
        }),
        // --- Перехват клиента отчётом «Звонков» (владелец 12.11.2026) -----
        reportTakeoverForce: setting({
            code: 'report_takeover_force',
            name: 'Перехват клиента: отчёт забирает всю работу по клиенту',
            description:
                'Когда менеджер отчитывается по клиенту, у которого открыта ' +
                'работа других сотрудников, вся она переходит к нему или ' +
                'закрывается — как при холодном обзвоне «с очищением». Самая ' +
                'свежая открытая основная сделка переходит к отчитавшемуся ' +
                'вместе с её открытыми задачами, остальные основные — в ' +
                '«Дубль», чужие сделки ХО и презентаций, задачи, презентации и ' +
                'ЗПР по клиенту закрываются. Затрагиваются только воронки ОП; ' +
                'ТМЦ, ОС и прочие воронки не трогаются. Выключено — чужая ' +
                'работа не трогается, отчёт заводит свою сделку.',
            type: 'boolean',
            default: false,
        }),
        leadClosingEnabled: setting({
            code: 'lead_closing_enabled',
            name: 'Закрывать лиды по итогу работы',
            description:
                'Лид, ставший работой, закрывается отчётом «Звонков»: был ' +
                'разговор, запланировано дело, отказ или продажа — ' +
                '«Сконвертирован»; «Не ЦА» — «Некачественный лид», в том числе ' +
                'задним числом; «Не состоялась» без другой работы клиента — ' +
                '«Не состоялась». Недозвон с перезвоном лид не закрывает. ' +
                'Открытые задачи лида перед закрытием остаются в сделке. ' +
                'Закрытые лиды не показываются в поиске дублей.',
            type: 'boolean',
            default: false,
        }),
        reportTakeoverConfirm: setting({
            code: 'report_takeover_confirm',
            name: 'Перехват клиента: спрашивать подтверждение',
            description:
                'Перед отправкой отчёта менеджер видит, чья работа перейдёт ' +
                'к нему или закроется, и сам решает: забрать или нет. ' +
                'Выключено — перехват без вопроса.',
            type: 'boolean',
            default: true,
        }),
        reportTakeoverNotifyPrevious: setting({
            code: 'report_takeover_notify_previous',
            name: 'Перехват клиента: оповещать прежнего ответственного',
            description:
                'Прежнему ответственному приходит уведомление в Битриксе: ' +
                'кто забрал клиента и что стало с его сделками и задачами.',
            type: 'boolean',
            default: true,
        }),
        // Решение владельца 14.12.2026: на alfacentr компания не должна
        // переходить к тому, кто открыл свою сделку (у компании бывают
        // сделки разных отделов). Читает DealOwnerUseCase (event-sales).
        // Решение владельца 14.12.2026: на alfacentr отчёт сотрудника ЦУП
        // (план дела на другого) переводил компанию на ответственного дела.
        // Читает EventReportSettingsResolver.companyFollowsWork (event-sales).
        reportTakeoverCompanyFollowsWork: setting({
            code: 'report_takeover_company_follows_work',
            name: 'Отчёт: компания переходит к ответственному работы',
            description:
                'После отчёта «Звонков» компании ставится ответственный ' +
                'работы — тот, на кого запланировано следующее дело (продажа ' +
                'и отказ — ответственный основной сделки). Выключено — ' +
                'ответственного компании отчёт не меняет: удобно, когда дела ' +
                'по клиенту ставят сотрудники разных отделов. Лид по-прежнему ' +
                'переходит к ответственному работы.',
            type: 'boolean',
            default: true,
        }),
        reportTakeoverAlignOnOpen: setting({
            code: 'report_takeover_align_on_open',
            name: 'Открыл свою сделку — компания и контакты переходят к нему',
            description:
                'Сотрудник открывает в «Звонках» свою открытую сделку — ' +
                'компания сделки и контакты сделки и компании с другим ' +
                'ответственным переводятся на него. Выключено — компанию и ' +
                'контакты не трогаем: удобно, когда у компании есть сделки ' +
                'разных отделов. Открытые лиды заявки следуют за сделкой в ' +
                'любом случае.',
            type: 'boolean',
            default: true,
        }),
        reportTakeoverProtectFromStage: setting({
            code: 'report_takeover_protect_from_stage',
            name: 'Перехват клиента: не забирать сделки начиная со стадии',
            description:
                'Сделку коллеги на этой стадии «ОП Основная» и дальше ' +
                'перехват не забирает и не закрывает — почти закрытую ' +
                'продажу по ошибке не потерять; менеджер видит её в ' +
                'предупреждении. «Без защиты» — забирать на любой стадии ' +
                '(например, если на портале висят сделки уволенных).',
            type: 'string',
            default: REPORT_TAKEOVER_PROTECT_NONE,
            options: REPORT_TAKEOVER_PROTECT_OPTIONS,
        }),
        baseDealTitleAssign: setting({
            code: 'base_deal_title_assign',
            name: 'Основная сделка: присваивать название по клиенту',
            description:
                'Включено — новая сделка «ОП Основная» получает название ' +
                'клиента: компании, а без компании — лида или контакта (отчёт ' +
                '«Звонков», переход заявки в работу; при запуске холодного ' +
                'обзвона — по настройке «Запуск ХО: название новой основной ' +
                'сделки»). Выключено — название не задаётся нигде, сделку ' +
                'называет Битрикс («Сделка #N»). Существующие сделки не ' +
                'переименовываются ни в каком режиме.',
            type: 'boolean',
            default: true,
        }),
        xoStartBaseDealTitle: setting({
            code: 'xo_start_base_deal_title',
            name: 'Запуск ХО: название новой основной сделки',
            description:
                'Как назвать основную сделку, которую создаёт запуск ' +
                'холодного обзвона, когда открытой основной у клиента нет. ' +
                '«По названию клиента» — название компании (у клиента без ' +
                'компании — название основной сделки, из которой запустили). ' +
                '«Название ставит Битрикс» — как раньше, «Сделка #N». ' +
                'Существующая основная сделка не переименовывается; сделка ' +
                'ХО всегда называется «Холодный обзвон …». Контакты клиента ' +
                'привязываются к новым сделкам при любом значении.',
            type: 'string',
            options: [
                {
                    code: XO_START_BASE_DEAL_TITLE_MODE.default,
                    name: 'Название ставит Битрикс («Сделка #N»)',
                },
                {
                    code: XO_START_BASE_DEAL_TITLE_MODE.client,
                    name: 'По названию клиента',
                },
            ],
            default: XO_START_BASE_DEAL_TITLE_MODE.default,
        }),
        xoStartCompanyFollowsResponsible: setting({
            code: 'xo_start_company_follows_responsible',
            name: 'Запуск ХО: компания и контакты переходят к ответственному обзвона',
            description:
                'Холодный обзвон на сотрудника ставит его ответственным ' +
                'компании и контактов клиента (компании, основной и входной ' +
                'сделок, открытых лидов). Выключено — компания и контакты ' +
                'остаются у прежних ответственных: удобно, когда обзвон ' +
                'ставят сотрудники другого отдела. Сделки, задача и лиды ' +
                'переходят к ответственному обзвона в любом случае.',
            type: 'boolean',
            default: true,
        }),
        xoStartBusyDuplicateTask: setting({
            code: 'xo_start_busy_duplicate_task',
            name: 'Запуск ХО, клиент в работе: вторая задача сотруднику',
            description:
                'Действует только в режиме «поставить работающему» (в ' +
                'запросе хука busy=assign или в поле «ОП ХО: клиент в ' +
                'работе» = assign): клиент уже в работе, и задачу ХО ' +
                'получает сотрудник, который ведёт его основную сделку. ' +
                'Настройка решает, что делать, если у этого сотрудника по ' +
                'клиенту уже есть открытая задача. «Ставить всегда» — ' +
                'вторая задача появится рядом с первой. «Не ставить при ' +
                'открытой задаче ХО» — обзвон уже запланирован, второй не ' +
                'нужен; задачи презентаций и обратных звонков не мешают. «Не ' +
                'ставить при любой открытой задаче ОП» — сотрудник и так ' +
                'идёт к клиенту, звонок лишний. Когда задача не ставится, в ' +
                'карточку запуска уходит пояснение со ссылкой на ' +
                'существующую задачу. На режимы «забрать» и «обойти» не ' +
                'влияет.',
            type: 'string',
            options: [
                {
                    code: XO_START_BUSY_DUPLICATE_TASK.always,
                    name: 'Ставить всегда',
                },
                {
                    code: XO_START_BUSY_DUPLICATE_TASK.skipXo,
                    name: 'Не ставить при открытой задаче ХО по клиенту',
                },
                {
                    code: XO_START_BUSY_DUPLICATE_TASK.skipAny,
                    name: 'Не ставить при любой открытой задаче ОП по клиенту',
                },
            ],
            default: XO_START_BUSY_DUPLICATE_TASK.skipXo,
        }),
        xoStartBusyResetBaseStage: setting({
            code: 'xo_start_busy_reset_base_stage',
            name: 'Запуск ХО, клиент в работе: возвращать основную в «Холодные»',
            description:
                'Действует только в режиме «поставить работающему» ' +
                '(busy=assign). Выключено — основная сделка клиента ' +
                'остаётся на своей стадии («Переговоры», «Презентация», ' +
                '«Документы» …): звонок добавляется к текущей работе и не ' +
                'стирает её прогресс; стадию дальше двигает отчёт по звонку, ' +
                'назад он её не откатывает. Включено — основная возвращается ' +
                'в «Холодные», как при обычном запуске обзвона, но остаётся ' +
                'на своём ответственном. Включать, если на портале обзвон по ' +
                'клиенту в работе означает «начать продажу заново».',
            type: 'boolean',
            default: false,
        }),
        /*
         * --- Прозвон роботом автодозвона (gsr, Бот Манго, 21.12.2026) -----
         *
         * На портале обзвон ведёт не человек, а робот: сделка «ОП Основная» в
         * стадии прозвона запускает автодозвон. Стадии прозвона заведены на
         * портале руками, их коды сгенерировал Битрикс (C97:UC_YJOC8K), и в
         * канон стадий portal-lib они не входят — поэтому задаются
         * НАСТРОЙКОЙ, а не кодом стадии (ai/rules/pbx-typing.md: magic string
         * в настройке портала, как xo_start_bot_user_ids, а не в коде).
         * Пусто — режим прозвона на портале выключен.
         */
        xoStartPozvonStage: setting({
            code: 'xo_start_pozvon_stage',
            name: 'Прозвон: стадия запуска автодозвона',
            description:
                'Стадия воронки «ОП Основная», вход в которую запускает ' +
                'робота автодозвона (на портале её завели руками, код вида ' +
                '«C97:UC_YJOC8K»). Отправка в прозвон переводит сюда основную ' +
                'сделку клиента и ставит ответственным сотрудника-бота из ' +
                'настройки «Сотрудники-боты обзвона». Пусто — режим прозвона ' +
                'выключен: ручка прозвона ничего не делает и пишет об этом в ' +
                'журнал. Если стадии с таким кодом на портале нет, стадия ' +
                'сделки не меняется, а в карточку уходит предупреждение.',
            type: 'string',
            default: '',
            pick: 'bitrix-deal-stage',
        }),
        xoStartPozvonRestartStage: setting({
            code: 'xo_start_pozvon_restart_stage',
            name: 'Прозвон: промежуточная стадия для перезапуска',
            description:
                'Робот автодозвона стартует только на ВХОД в стадию ' +
                'прозвона, поэтому «позвонить ещё раз» — это увести сделку в ' +
                'другую стадию и вернуть обратно. Здесь указывается та ' +
                'другая стадия (на портале это «Дозвон»). Перезапуск делает ' +
                'два отдельных шага с паузой: сюда, затем назад в стадию ' +
                'прозвона. Пусто — перезапуск не работает (отправка в ' +
                'прозвон при этом работает).',
            type: 'string',
            default: '',
            pick: 'bitrix-deal-stage',
        }),
        xoStartPozvonSkipStages: setting({
            code: 'xo_start_pozvon_skip_stages',
            name: 'Прозвон: стадии, которые не трогать',
            description:
                'Стадии воронки «ОП Основная», сделки которых прозвон ' +
                'пропускает — и при отправке, и при перезапуске (на портале ' +
                'это «Не трогать»). Несколько — через запятую. Клиент в ' +
                'такой стадии останется нетронутым, в журнал прогона уйдёт ' +
                'строка «пропущен: стадия исключена». Пусто — исключений нет.',
            type: 'string',
            default: '',
            pick: 'bitrix-deal-stages',
        }),
        /*
         * Подстраховка прозвона (23.12.2026): БП ставит метку «ОП Прозвон:
         * поставлен в очередь» перед вебхуком, прозвон стирает её, когда
         * отработал. Метка висит — запуск потерян, крон досылает. Выключено по
         * умолчанию: без доработанного БП меток нет и досылать нечего.
         */
        xoStartPozvonRescueEnabled: setting({
            code: 'xo_start_pozvon_rescue_enabled',
            name: 'Прозвон: подстраховка включена',
            description:
                'Крон раз в 10 минут, в рабочее время портала, ищет компании ' +
                'и сделки с непустой меткой «ОП Прозвон: поставлен в очередь». ' +
                'Метку ставит бизнес-процесс перед вебхуком прозвона, а прозвон ' +
                'стирает её, когда отработал. Метка висит дольше 15 минут — ' +
                'запуск потерян (вебхук не дошёл, выкладка, сбой записи), и крон ' +
                'запускает прозвон по клиенту ещё раз. Метку старше трёх суток ' +
                'не досылает — шлёт тревогу «проверьте вручную». Перед ' +
                'включением поле должно стоять на портале, а бизнес-процесс — ' +
                'ставить метку.',
            type: 'boolean',
            default: false,
        }),
        // --- Подстраховка ХО по компаниям и сделкам (крон досыла) --------
        xoRescueEnabled: setting({
            code: 'xo_rescue_enabled',
            name: 'Подстраховка ХО: включена',
            description:
                'Крон дожимает компании и сделки, по которым холодный ' +
                'звонок отправляли, но работа не создалась (хук упал). ' +
                'Ищет по меткам «взято в очередь» / «хук отправлен», ' +
                'которые робот пишет перед вызовом хука.',
            type: 'boolean',
            default: false,
        }),
        xoRescueMaxPerRun: setting({
            code: 'xo_rescue_max_per_run',
            name: 'Подстраховка ХО: лимит за прогон',
            description:
                'Максимум элементов за один тик крона — защита от того, ' +
                'чтобы разом дослать сотни звонков после долгого простоя.',
            type: 'number',
            default: 20,
        }),
        xoRescueMarkerMaxAgeHours: setting({
            code: 'xo_rescue_marker_max_age_hours',
            name: 'Подстраховка ХО: не досылать метки старше (часов)',
            description:
                'Метка «взято в очередь» без подтверждения старше этого ' +
                'срока — не досылается: это не только что упавший хук, а ' +
                'старый сбой, и ХО за это время могли отработать вручную. ' +
                'Такие элементы пишутся в лог «проверьте вручную». 72 часа ' +
                'покрывают выходные; при первом включении на портале после ' +
                'сбоя можно поставить меньше — тогда старые метки не тронутся.',
            type: 'number',
            default: 72,
        }),
        xoRescueMarkerSince: setting({
            code: 'xo_rescue_marker_since',
            name: 'Подстраховка ХО: учитывать метки начиная с',
            description:
                'Дата и время по времени портала, например «02.10.2026 09:00». ' +
                'Метки «взято в очередь», поставленные раньше, подстраховка не ' +
                'досылает никогда — это работа до её включения, ХО могли уже ' +
                'отработать. Ставьте момент включения подстраховки (после того ' +
                'как робот ставит метку правильно). Пусто — без нижней даты, ' +
                'действует только «не досылать метки старше».',
            type: 'string',
            default: '',
        }),
        xoRescueOrphanEnabled: setting({
            code: 'xo_rescue_orphan_enabled',
            name: 'Подстраховка ХО: искать по дате звонка',
            description:
                'ВТОРОЙ способ поиска, независимый от меток робота: ' +
                '«дата ХО заполнена, а работы по ней не появилось». Ловит ' +
                'случай, когда робот упал ДО того, как поставил метку. ' +
                'Приблизительный — включайте после того, как посмотрите в ' +
                'логе, кого он забирает (по умолчанию выключен).',
            type: 'boolean',
            default: false,
        }),
        xoRescueOrphanDryRun: setting({
            code: 'xo_rescue_orphan_dry_run',
            name: 'Подстраховка ХО: дата звонка только в лог',
            description:
                'Второй способ ищет кандидатов и пишет их в лог, но НЕ ' +
                'досылает звонки. Включите вместе с поиском по дате, ' +
                'посмотрите один-два прогона, кого он забирает, — и только ' +
                'потом выключайте холостой ход. По умолчанию включён: ' +
                'лишняя досылка уводит клиента у работающего менеджера.',
            type: 'boolean',
            default: true,
        }),
        xoRescueOrphanLookbackHours: setting({
            code: 'xo_rescue_orphan_lookback_hours',
            name: 'Подстраховка ХО: окно поиска по дате (часов)',
            description:
                'Насколько старые даты ХО ещё считаются потерянной ' +
                'работой. Слишком маленькое окно не переживёт выходные ' +
                '(звонок с вечера пятницы к утру понедельника выпадет), ' +
                'слишком большое подметёт историю давно отработанных ' +
                'клиентов. 96 часов покрывают длинные выходные.',
            type: 'number',
            default: 96,
        }),
        xoRescueOrphanWorkingDays: setting({
            code: 'xo_rescue_orphan_working_days',
            name: 'Подстраховка ХО: окно считать в рабочих днях',
            description:
                'Окно поиска отсчитывается по рабочему календарю портала, ' +
                'а не по календарным часам: выходные и праздники не ' +
                '«съедают» окно. Требует доступа к календарю портала ' +
                '(scope calendar); без него отсчёт календарный.',
            type: 'boolean',
            default: false,
        }),
        // --- Подстраховка холодного обзвона ТМЦ (модуль cold-hook-tmc) ---
        coldTmcRescueEnabled: setting({
            code: 'cold_tmc_rescue_enabled',
            name: 'Подстраховка обзвона ТМЦ: включена',
            description:
                'Раз в полчаса в рабочее время ищет компании и сделки, где бизнес-процесс поставил обзвон ТМЦ в очередь, а отметки «отправлен» нет, и ставит обзвон ещё раз.',
            type: 'boolean',
            default: false,
        }),
        coldTmcRescueDryRun: setting({
            code: 'cold_tmc_rescue_dry_run',
            name: 'Подстраховка обзвона ТМЦ: только в журнал',
            description:
                'Потерянные запуски записываются в журнал, обзвоны не ставятся. Выключайте после просмотра одного-двух дней.',
            type: 'boolean',
            default: true,
        }),
        coldTmcRescueResendAfterMinutes: setting({
            code: 'cold_tmc_rescue_resend_after_minutes',
            name: 'Подстраховка обзвона ТМЦ: считать потерянным через (минут)',
            description:
                'Сколько ждать отметку «отправлен» после постановки в очередь.',
            type: 'number',
            default: 30,
        }),
        coldTmcRescueMarkerMaxAgeHours: setting({
            code: 'cold_tmc_rescue_marker_max_age_hours',
            name: 'Подстраховка обзвона ТМЦ: не досылать старше (часов)',
            description:
                'Более давние запуски не ставятся: клиента могли обзвонить вручную. О них приходит одно сообщение в Telegram.',
            type: 'number',
            default: 72,
        }),
        coldTmcRescueMarkerSince: setting({
            code: 'cold_tmc_rescue_marker_since',
            name: 'Подстраховка обзвона ТМЦ: учитывать начиная с',
            description:
                'Дата и время по времени портала, например «11.01.2027 09:00». Запуски раньше не досылаются. Ставьте момент включения. Пусто — без нижней даты.',
            type: 'string',
            default: '',
        }),
        coldTmcRescueMaxPerRun: setting({
            code: 'cold_tmc_rescue_max_per_run',
            name: 'Подстраховка обзвона ТМЦ: не больше за раз',
            description:
                'Сколько обзвонов поставить за один прогон на компании и сделках вместе. Остальные — в следующий.',
            type: 'number',
            default: 20,
        }),
        coldTmcRescueMaxAttempts: setting({
            code: 'cold_tmc_rescue_max_attempts',
            name: 'Подстраховка обзвона ТМЦ: попыток на один запуск',
            description:
                'После стольких досылок запуск больше не повторяется, приходит сообщение в Telegram.',
            type: 'number',
            default: 3,
        }),
        // === Аудит сделок (deal-audit): «забытые» сделки ==================
        // Крон считает ПРИЗНАКИ по открытым сделкам ОП и пишет их в поля
        // сделки, чтобы забытая работа искалась штатным фильтром CRM и
        // годилась как вход для роботов. Ничего не создаёт и не двигает —
        // только размечает (решение владельца 15.09.2026).
        dealAuditEnabled: setting({
            code: 'deal_audit_enabled',
            name: 'Аудит сделок: включён',
            description:
                'Раз в неделю или раз в месяц, ночью, по каждому отделу ' +
                'продаж берутся самые давние открытые сделки воронки ОП и ' +
                'размечаются «забытые»: без задачи, с просроченной ' +
                'задачей, без работы долгое время, забытые перед ' +
                'продажей/отказом. Перед ' +
                'включением установите поля аудита (op_audit_*) на сделку. ' +
                'По умолчанию ВЫКЛЮЧЕНО — фича обкатывается.',
            type: 'boolean',
            default: false,
        }),
        // Расписание — календарное и только ночное (владелец, 05.10.2026):
        // прежний «интервал в минутах» сползал по суткам и попадал в рабочий
        // день — сотни запросов подряд в общий лимит Битрикса.
        dealAuditFrequency: setting({
            code: 'deal_audit_frequency',
            name: 'Аудит сделок: как часто',
            description:
                'Аудит идёт только в нерабочее время, ночью по часам ' +
                'портала: раз в неделю — в ночь на понедельник, раз в месяц ' +
                '— в ночь на первое число. Если в эту ночь прогон не ' +
                'состоялся, он уйдёт в ближайшую следующую ночь. Проверить ' +
                'не дожидаясь расписания можно ручным запуском.',
            type: 'string',
            options: [
                { code: 'weekly', name: 'Раз в неделю (ночь на понедельник)' },
                { code: 'monthly', name: 'Раз в месяц (ночь на первое число)' },
            ],
            default: 'weekly',
        }),
        dealAuditMaxPerDepartment: setting({
            code: 'deal_audit_max_per_department',
            name: 'Аудит сделок: сделок на отдел за прогон',
            description:
                'Сколько сделок берётся в один прогон по каждому отделу ' +
                'продаж: самые давние по дате последней активности. Сделки ' +
                'сотрудников вне отделов продаж идут отдельной группой с ' +
                'тем же лимитом. Больше 50 Битрикс за один запрос не отдаёт.',
            type: 'number',
            default: 50,
        }),
        dealAuditDryRun: setting({
            code: 'deal_audit_dry_run',
            name: 'Аудит сделок: только считать (не писать)',
            description:
                'Признаки считаются и попадают в лог и в ответ ручного ' +
                'прогона, но в карточки НЕ пишутся. Включено по умолчанию: ' +
                'сначала смотрим один-два прогона, кого аудит помечает, и ' +
                'только потом разрешаем запись.',
            type: 'boolean',
            default: true,
        }),
        dealAuditMaxPerRun: setting({
            code: 'deal_audit_max_per_run',
            name: 'Аудит сделок: лимит за прогон',
            description:
                'Максимум карточек сделок, в которые за один прогон ' +
                'записываются признаки. Защита от лавины записей на ' +
                'большом портале: остальные доедут следующим прогоном.',
            type: 'number',
            default: 500,
        }),
        dealAuditIdleDays: setting({
            code: 'deal_audit_idle_days',
            name: 'Аудит: дней без работы = «забыта»',
            description:
                'Сколько дней по сделке не было никакой активности ' +
                '(звонок, дело, комментарий, правка), чтобы она считалась ' +
                'забытой. Отсчёт от последней активности карточки.',
            type: 'number',
            default: 14,
        }),
        dealAuditOverdueHours: setting({
            code: 'deal_audit_overdue_hours',
            name: 'Аудит: часов просрочки задачи',
            description:
                'С какой просрочки дедлайна открытая задача считается ' +
                'просроченной. Меньше суток даёт ложные срабатывания на ' +
                'задачах «на сегодня».',
            type: 'number',
            default: 24,
        }),
        dealAuditStageStuckDays: setting({
            code: 'deal_audit_stage_stuck_days',
            name: 'Аудит: дней в одной стадии = «застряла»',
            description:
                'Сколько дней сделка стоит в одной стадии, чтобы попасть ' +
                'в признак «застряла». Считается от даты последнего ' +
                'перемещения по воронке.',
            type: 'number',
            default: 30,
        }),
        dealAuditForgotCloseDays: setting({
            code: 'deal_audit_forgot_close_days',
            name: 'Аудит: дней до «забыли закрыть»',
            description:
                'Сделка стоит в предпродажных стадиях (в решении, в ' +
                'оплате, поставка) дольше этого срока без активности — ' +
                'признак «забыли перевести в продажу или отказ».',
            type: 'number',
            default: 21,
        }),
        dealAuditDigestToManager: setting({
            code: 'deal_audit_digest_to_manager',
            name: 'Аудит: сводку сотруднику',
            description:
                'Каждому ответственному менеджеру уходит уведомление ' +
                'портала со СВОИМИ забытыми сделками (BB-код со ссылками ' +
                'на карточки). По умолчанию выключено: сначала смотрим ' +
                'разметку в карточках, потом включаем рассылку.',
            type: 'boolean',
            default: false,
        }),
        dealAuditDigestToHead: setting({
            code: 'deal_audit_digest_to_head',
            name: 'Аудит: сводку РОПу',
            description:
                'Руководителю отдела, в котором состоит ответственный ' +
                '(РОП и его заместители), уходит сводка по забытым сделкам ' +
                'его сотрудников. Руководитель определяется по структуре ' +
                'компании; если у отдела руководителя нет — берётся ' +
                'руководитель вышестоящего отдела.',
            type: 'boolean',
            default: false,
        }),
        dealAuditDigestUserIds: setting({
            code: 'deal_audit_digest_user_ids',
            name: 'Аудит: сводка по всей структуре — кому',
            description:
                'Bitrix ID сотрудников через запятую: «1, 42». Им уходит ' +
                'ОБЩАЯ сводка по всем отделам и подотделам портала — ' +
                'независимо от того, чей менеджер забыл сделку и есть ли у ' +
                'получателя свои подчинённые. Пусто — общая сводка не ' +
                'отправляется.',
            type: 'string',
            default: '',
            pick: 'bitrix-users',
        }),
        dealAuditDigestDepartmentUserIds: setting({
            code: 'deal_audit_digest_department_user_ids',
            name: 'Аудит: сводка по своему отделу — кому',
            description:
                'Bitrix ID сотрудников через запятую. Каждый получает ' +
                'забытые сделки сотрудников СВОЕГО отдела и всех его ' +
                'подотделов (свои сделки — нет). Свой отдел — тот, где он ' +
                'числится или которым руководит. Нужна, когда человек ' +
                'отвечает за отдел, но в структуре Битрикса не отмечен его ' +
                'руководителем, — тогда «Сводку РОПу» он не получает.',
            type: 'string',
            default: '',
            pick: 'bitrix-users',
        }),
        dealAuditDigestExcludeUserIds: setting({
            code: 'deal_audit_digest_exclude_user_ids',
            name: 'Аудит: не включать в сводки сделки сотрудников',
            description:
                'Bitrix ID сотрудников через запятую: их забытые сделки не ' +
                'попадают ни в одну сводку — тестовые аккаунты, ' +
                'руководство, интеграторы. Разметка в карточках сделок ' +
                'остаётся как есть.',
            type: 'string',
            default: '',
            pick: 'bitrix-users',
        }),
        dealAuditDigestLimit: setting({
            code: 'deal_audit_digest_limit',
            name: 'Аудит сделок: строк в сводке',
            description:
                'Сколько сделок перечислять в одном уведомлении. Остаток ' +
                'сворачивается в строку «и ещё N» — уведомление портала не ' +
                'резиновое, а простыня на 300 строк не читается.',
            type: 'number',
            default: 20,
        }),
        dealAuditDigestChannels: setting({
            code: 'deal_audit_digest_channels',
            name: 'Аудит: как доставлять сводку',
            description:
                'Можно отметить несколько. Личное сообщение: менеджеру — ' +
                'одно, руководителю — итог по сотрудникам и по сообщению на ' +
                'каждого; пока портал работает через вебхук, сообщения идут ' +
                'от владельца вебхука. Задача: сводка в описании, срок через ' +
                'сутки, прошлая открытая задача-сводка закрывается. ' +
                'Уведомление: колокольчик, его легко пропустить. Ничего не ' +
                'отмечено — личное сообщение.',
            type: 'string',
            default: DEAL_AUDIT_DIGEST_DEFAULT_CHANNEL,
            isList: true,
            options: DEAL_AUDIT_DIGEST_CHANNEL_OPTIONS,
        }),
        // === Движение сделок (deal-movement, этап 7.3) ======================
        // Ночной счёт статусов открытых сделок ОП (подписи — в
        // lib/deal-movement-status-titles.const.ts). Статус считает код.
        // Запись в ленту сделки и подсказки модели — отдельными
        // переключателями, всё новое по умолчанию выключено (17.11.2026).
        dealMovementEnabled: setting({
            code: 'deal_movement_enabled',
            name: 'Движение сделок: включено',
            description:
                'Каждую ночь (с 2 до 5 часов по времени портала) все ' +
                'открытые сделки воронки «ОП Основная» получают статус: ' +
                `${DEAL_MOVEMENT_STATUS_LIST_TEXT}. Статус считается по стадиям, звонкам и ` +
                'делам по сделке и договорённостям из разобранных звонков. ' +
                'Само по себе это только подсчёт: итог ночи приходит ' +
                'команде April, а писать ли в сделки — отдельная настройка ' +
                'ниже. По умолчанию выключено.',
            type: 'boolean',
            default: false,
        }),
        dealMovementWindowDays: setting({
            code: 'deal_movement_window_days',
            name: 'Движение сделок: окно свежих событий, дней',
            description:
                'За сколько последних дней смотреть на события сделки: ' +
                'откат стадии, звонки (в том числе недозвоны), дела и ' +
                'задачи, выполненные договорённости. Нет ничего за это окно ' +
                `— сделка ${dealMovementStatusQuoted('abandoned')}, если ` +
                'стоит в стадии дольше срока.',
            type: 'number',
            default: 14,
        }),
        dealMovementStuckDays: setting({
            code: 'deal_movement_stuck_days',
            name: 'Движение сделок: общий срок стадии, дней',
            description:
                'Срок стадии берётся из истории портала: за сколько дней ' +
                'из стадии уходят 9 сделок из 10. Если по стадии мало ' +
                'истории (меньше 20 сделок), действует этот общий срок. ' +
                'Сделка дольше срока в стадии: работа по ней есть — ' +
                `${dealMovementStatusQuoted('stuck')}, нет ни звонков, ни ` +
                `дел — ${dealMovementStatusQuoted('abandoned')}.`,
            type: 'number',
            default: 21,
        }),
        dealMovementAgreedStillDays: setting({
            code: 'deal_movement_agreed_still_days',
            name: 'Движение сделок: дней после согласия без движения',
            description:
                'Клиент по звонку принципиально согласился, а стадия сделки ' +
                'после этого не менялась столько дней — сделка ' +
                `${dealMovementStatusQuoted('at_risk')}.`,
            type: 'number',
            default: 12,
        }),
        dealMovementCallsLookbackDays: setting({
            code: 'deal_movement_calls_lookback_days',
            name: 'Движение сделок: звонки и дела за сколько дней',
            description:
                'Какие разобранные звонки учитывать: последние две оценки ' +
                'продвижения, последнюю договорённость и согласие клиента. ' +
                `У сделок, которым грозит ${dealMovementStatusQuoted('abandoned')}, ` +
                'за этот же срок смотрятся все звонки и дела — чтобы ' +
                'написать, сколько дней по сделке ничего не было. Больше ' +
                'срок — точнее статус у редких сделок, но дольше ночной счёт.',
            type: 'number',
            default: 60,
        }),
        dealMovementMaxDeals: setting({
            code: 'deal_movement_max_deals',
            name: 'Движение сделок: потолок сделок за ночь',
            description:
                'Защита от перегрузки портала: если открытых сделок больше, ' +
                'за ночь оцениваются самые новые, остальные сохраняют ' +
                'прошлый статус, а в итоге ночи появляется предупреждение.',
            type: 'number',
            default: 10000,
        }),
        dealMovementWriteNotes: setting({
            code: 'deal_movement_write_notes',
            name: 'Движение сделок: писать в ленту сделки',
            description:
                'Когда статус сделки меняется, ночью в её ленту пишется ' +
                'короткая запись: новый статус, каким он был, почему и ' +
                'сколько дней сделка в стадии; у проблемных сделок — ещё ' +
                '«что сделать». Сделкам ' +
                `${dealMovementStatusQuoted('abandoned')} в ленту не пишется ` +
                '— их никто не открывает, они видны в сводке. Днём записи ' +
                'не делаются, даже при ручном пересчёте. По одной сделке — ' +
                'не чаще раза в три дня. Выключено — только подсчёт, в ' +
                'сделки ничего не пишется. По умолчанию выключено.',
            type: 'boolean',
            default: false,
        }),
        dealMovementNoteKind: setting({
            code: 'deal_movement_note_kind',
            name: 'Движение сделок: вид записи в ленте',
            description:
                'Служебная запись журнала — отмечена значком и не ' +
                'редактируется; она не сдвигает «последнюю активность» ' +
                'сделки. Комментарий — обычная запись в ленте сделки, её ' +
                'видит каждый, кто открывает сделку; но он сдвигает ' +
                '«последнюю активность» сделки (по проверке 18.11.2026). ' +
                'По умолчанию — служебная запись журнала.',
            type: 'string',
            default: DEAL_MOVEMENT_DEFAULT_NOTE_KIND,
            options: DEAL_MOVEMENT_NOTE_KIND_OPTIONS,
        }),
        dealMovementMaxNotes: setting({
            code: 'deal_movement_max_notes',
            name: 'Движение сделок: записей в сделки за ночь',
            description:
                'Не больше стольких записей в ленты сделок за ночь на ' +
                'портал. Сначала — самые тревожные статусы и крупные ' +
                'сделки; остальные получат запись в следующие ночи.',
            type: 'number',
            default: 100,
        }),
        dealMovementMaxTexts: setting({
            code: 'deal_movement_max_texts',
            name: 'Движение сделок: подсказок «что сделать» за ночь',
            description:
                'Для проблемных сделок, которым пишется запись в ленту, ' +
                'программа просит модель коротко написать, что сделать. ' +
                'Не больше стольких подсказок за ночь на портал; сверх ' +
                'этого запись уходит без подсказки.',
            type: 'number',
            default: 50,
        }),
        dealMovementDigestEnabled: setting({
            code: 'deal_movement_digest_enabled',
            name: 'Движение сделок: сводка руководителям',
            description:
                'После ночного счёта руководители получают сводку: сколько ' +
                'сделок в каждом статусе, какие сделки стали проблемными и ' +
                'крупнейшие проблемные сделки. Когда приходит — настройка ' +
                '«когда слать сводку». Кому и как доставлять — те же ' +
                'получатели и каналы, что у сводки аудита сделок. По ' +
                'умолчанию выключено.',
            type: 'boolean',
            default: false,
        }),
        dealMovementDigestMode: setting({
            code: 'deal_movement_digest_mode',
            name: 'Движение сделок: когда слать сводку',
            description:
                'Только когда появились новые проблемные сделки — утром, ' +
                'если этой ночью у руководителя появилась сделка, которая ' +
                'перестала двигаться или ей стало хуже. Каждое утро — если ' +
                'среди его сделок есть хоть одна проблемная. Раз в неделю ' +
                'или раз в две недели — в выбранный ниже день: что ' +
                'изменилось с прошлой сводки, крупнейшие проблемные ' +
                `сделки, сделки ${dealMovementStatusQuoted('abandoned')} ` +
                'отдельно и сделки, которые стоят в стадии вдвое, втрое и ' +
                'больше дольше обычного. По умолчанию — только новые.',
            type: 'string',
            default: DEAL_MOVEMENT_DEFAULT_DIGEST_MODE,
            options: DEAL_MOVEMENT_DIGEST_MODE_OPTIONS,
        }),
        dealMovementDigestWeekday: setting({
            code: 'deal_movement_digest_weekday',
            name: 'Движение сделок: день недельной сводки (1–7)',
            description:
                'Для сводки раз в неделю или раз в две недели: в какой ' +
                'день она приходит — 1 — понедельник, 7 — воскресенье, по ' +
                'времени портала. Если в этот день ночной счёт не прошёл, ' +
                'сводка придёт в тот же день следующей недели. По ' +
                'умолчанию — понедельник.',
            type: 'number',
            default: DEAL_MOVEMENT_DEFAULT_DIGEST_WEEKDAY,
        }),
        dealMovementDigestTop: setting({
            code: 'deal_movement_digest_top',
            name: 'Движение сделок: сделок в списках сводки',
            description:
                'Сколько сделок показывать в каждом списке сводки (под ' +
                'риском, крупнейшие проблемные, без внимания, давно без ' +
                'продвижения) — самые крупные по сумме.',
            type: 'number',
            default: 15,
        }),
        // === Отчёт по дублям сделок (duplicate-report) =====================
        // Раз в неделю: клиенты с несколькими открытыми сделками воронки ОП —
        // руководителям задачей с Excel. Крон только читает CRM и ставит
        // задачи, сделки не объединяет (решение владельца 01.10.2026).
        duplicateReportEnabled: setting({
            code: 'duplicate_report_enabled',
            name: 'Отчёт по дублям сделок: включён',
            description:
                'Раз в неделю крон находит клиентов, у которых больше одной ' +
                'открытой сделки в воронке ОП, и ставит руководителям задачу ' +
                'с Excel-отчётом: какую сделку оставить основной, что ' +
                'присоединить, где решать руководителю. Сделки сам не ' +
                'объединяет. По умолчанию ВЫКЛЮЧЕНО.',
            type: 'boolean',
            default: false,
        }),
        duplicateReportWeekday: setting({
            code: 'duplicate_report_weekday',
            name: 'Отчёт по дублям: день недели (1–7)',
            description:
                'В какой день недели приходит отчёт: 1 — понедельник, 7 — ' +
                'воскресенье. Если в этот день отчёт не ушёл (бэк или ' +
                'Битрикс были недоступны), он уйдёт в следующие дни этой ' +
                'недели, не раньше часа отправки.',
            type: 'number',
            default: 1,
        }),
        duplicateReportHour: setting({
            code: 'duplicate_report_hour',
            name: 'Отчёт по дублям: час отправки (0–23)',
            description:
                'С какого часа в выбранный день уходит отчёт — по часовому ' +
                'поясу портала. Крон проверяет раз в час, поэтому отчёт ' +
                'приходит в течение этого часа.',
            type: 'number',
            default: 9,
        }),
        duplicateReportCountOnly: setting({
            code: 'duplicate_report_count_only',
            name: 'Отчёт по дублям: только считать',
            description:
                'Отчёт считается, итог приходит только в технический чат ' +
                'Telegram: файлы на Диск не загружаются, задачи не ' +
                'ставятся. Включено по умолчанию — сначала смотрим цифры, ' +
                'потом разрешаем задачи. Если выключить в ту же неделю, ' +
                'задачи уйдут при ближайшей проверке, не через неделю.',
            type: 'boolean',
            default: true,
        }),
        duplicateReportToHead: setting({
            code: 'duplicate_report_to_head',
            name: 'Отчёт по дублям: руководителю отдела (РОПу)',
            description:
                'Руководитель отдела по структуре компании получает ' +
                'клиентов, у которых хоть одна из сделок — на его ' +
                'сотруднике. Если у отдела нет руководителя — берётся ' +
                'руководитель вышестоящего отдела. Клиенты, у которых все ' +
                'ответственные уволены или ушли из отдела продаж, уходят ' +
                'руководителям верхних отделов продаж.',
            type: 'boolean',
            default: true,
        }),
        duplicateReportDepartmentUserIds: setting({
            code: 'duplicate_report_department_user_ids',
            name: 'Отчёт по дублям: по своему отделу — кому',
            description:
                'Bitrix ID сотрудников через запятую. Каждый получает ' +
                'клиентов, у которых хоть одна сделка — на сотруднике его ' +
                'отдела или подотделов. Свой отдел — тот, где он числится ' +
                'или которым руководит. Нужна, когда человек отвечает за ' +
                'отдел, но в структуре Битрикса не отмечен руководителем.',
            type: 'string',
            default: '',
            pick: 'bitrix-users',
        }),
        duplicateReportUserIds: setting({
            code: 'duplicate_report_user_ids',
            name: 'Отчёт по дублям: по всей структуре — кому',
            description:
                'Bitrix ID сотрудников через запятую: «1, 42». Им уходит ' +
                'отчёт по ВСЕМ клиентам-дублям портала. Пусто — общий ' +
                'отчёт не отправляется.',
            type: 'string',
            default: '',
            pick: 'bitrix-users',
        }),
        duplicateReportExcludeUserIds: setting({
            code: 'duplicate_report_exclude_user_ids',
            name: 'Отчёт по дублям: не включать сделки сотрудников',
            description:
                'Bitrix ID сотрудников через запятую: их сделок нет в ' +
                'отчёте вовсе — тестовые аккаунты, руководство. Клиент, у ' +
                'которого после этого осталась одна сделка, из отчёта ' +
                'выпадает.',
            type: 'string',
            default: '',
            pick: 'bitrix-users',
        }),
        duplicateReportDeadlineDays: setting({
            code: 'duplicate_report_deadline_days',
            name: 'Отчёт по дублям: срок задачи (рабочих дней)',
            description:
                'Срок задачи-отчёта — конец указанного рабочего дня по ' +
                'календарю портала, считая день отчёта. Прошлая задача с ' +
                'отчётом закрывается сама, когда приходит новая или когда ' +
                'дублей у получателя больше нет.',
            type: 'number',
            default: 3,
        }),
        // === Итоги периода по менеджерам (period-digest, этап 7.4) =========
        // Раз в неделю и раз в месяц: карточка на каждого менеджера отдела
        // продаж — числа периода, сравнение с прошлым, рекомендации с целью;
        // руководителям задачей с Excel. Всё выключено по умолчанию, «только
        // считать» включено (решение 17.11.2026). Сводки сотруднику в
        // админке нет: роль зарезервирована в коде @lib/rop-reports.
        periodDigestEnabled: setting({
            code: 'period_digest_enabled',
            name: 'Итоги периода по менеджерам: включено',
            description:
                'Раз в неделю и раз в месяц программа подводит итоги по ' +
                'каждому менеджеру отдела продаж: сколько звонков разобрано, ' +
                'как изменились оценки по разделам разговора, что ' +
                'получилось по прошлым рекомендациям, — и даёт до трёх новых ' +
                'рекомендаций с целью на следующий период. Руководителю ' +
                'ставится задача с итогами и файлом Excel. Пока включено ' +
                '«Только считать» (ниже), задачи не ставятся. По умолчанию ' +
                'выключено.',
            type: 'boolean',
            default: false,
        }),
        periodDigestCountOnly: setting({
            code: 'period_digest_count_only',
            name: 'Итоги периода: только считать',
            description:
                'Итоги считаются и сохраняются, сводка выпуска приходит ' +
                'только команде April в технический чат: файлы на Диск не ' +
                'загружаются, задачи руководителям не ставятся. Включено по ' +
                'умолчанию — сначала смотрим цифры, потом разрешаем задачи.',
            type: 'boolean',
            default: true,
        }),
        periodDigestKinds: setting({
            code: 'period_digest_kinds',
            name: 'Итоги периода: за какие периоды',
            description:
                'Можно отметить оба. Неделя — итоги прошлой календарной ' +
                'недели (понедельник — воскресенье), приходят в выбранный ' +
                'день недели. Месяц — итоги прошлого месяца, приходят в ' +
                'первый рабочий день нового месяца по календарю портала. ' +
                'Ничего не отмечено — итоги не выпускаются.',
            type: 'string',
            default: PERIOD_DIGEST_DEFAULT_KINDS,
            isList: true,
            options: PERIOD_DIGEST_KIND_OPTIONS,
        }),
        periodDigestWeekday: setting({
            code: 'period_digest_weekday',
            name: 'Итоги недели: день недели (1–7)',
            description:
                'В какой день приходят итоги прошлой недели: 1 — ' +
                'понедельник, 7 — воскресенье. Нерабочий по календарю ' +
                'портала день пропускается — итоги придут в следующий ' +
                'рабочий день. Не ушли в свой день (портал или Битрикс были ' +
                'недоступны) — уйдут позже на той же неделе, не раньше часа ' +
                'отправки.',
            type: 'number',
            default: 1,
        }),
        periodDigestHour: setting({
            code: 'period_digest_hour',
            name: 'Итоги периода: час отправки (0–23)',
            description:
                'С какого часа по времени портала уходят итоги — и недели, ' +
                'и месяца. Проверка идёт раз в час, поэтому задача приходит ' +
                'в течение этого часа.',
            type: 'number',
            default: 9,
        }),
        periodDigestToHead: setting({
            code: 'period_digest_to_head',
            name: 'Итоги периода: руководителю отдела (РОПу)',
            description:
                'Руководитель отдела по структуре компании получает итоги ' +
                'по менеджерам своего отдела. Если у отдела нет ' +
                'руководителя — берётся руководитель вышестоящего отдела. ' +
                'Менеджеров, которых не к кому отнести, получают ' +
                'руководители верхних отделов продаж.',
            type: 'boolean',
            default: true,
        }),
        periodDigestDepartmentUserIds: setting({
            code: 'period_digest_department_user_ids',
            name: 'Итоги периода: по своему отделу — кому',
            description:
                'Bitrix ID сотрудников через запятую. Каждый получает итоги ' +
                'по менеджерам своего отдела и всех его подотделов. Свой ' +
                'отдел — тот, где он числится или которым руководит. Нужна, ' +
                'когда человек отвечает за отдел, но в структуре Битрикса не ' +
                'отмечен руководителем.',
            type: 'string',
            default: '',
            pick: 'bitrix-users',
        }),
        periodDigestUserIds: setting({
            code: 'period_digest_user_ids',
            name: 'Итоги периода: по всей структуре — кому',
            description:
                'Bitrix ID сотрудников через запятую: «1, 42». Им приходят ' +
                'итоги по ВСЕМ менеджерам отделов продаж портала. Пусто — ' +
                'общие итоги не отправляются.',
            type: 'string',
            default: '',
            pick: 'bitrix-users',
        }),
        periodDigestExcludeUserIds: setting({
            code: 'period_digest_exclude_user_ids',
            name: 'Итоги периода: не подводить итоги сотрудникам',
            description:
                'Bitrix ID сотрудников через запятую: по ним итоги не ' +
                'считаются и в задачи не попадают — тестовые аккаунты, ' +
                'руководители со своими звонками, стажёры на обучении.',
            type: 'string',
            default: '',
            pick: 'bitrix-users',
        }),
        periodDigestDeadlineDaysWeek: setting({
            code: 'period_digest_deadline_days_week',
            name: 'Итоги недели: срок задачи (рабочих дней)',
            description:
                'Срок задачи с итогами недели — конец указанного рабочего ' +
                'дня по календарю портала, считая день выпуска. Прошлая ' +
                'задача с итогами недели закрывается сама, когда приходит ' +
                'новая.',
            type: 'number',
            default: 3,
        }),
        periodDigestDeadlineDaysMonth: setting({
            code: 'period_digest_deadline_days_month',
            name: 'Итоги месяца: срок задачи (рабочих дней)',
            description:
                'Срок задачи с итогами месяца — конец указанного рабочего ' +
                'дня по календарю портала, считая день выпуска. Прошлая ' +
                'задача с итогами месяца закрывается сама, когда приходит ' +
                'новая.',
            type: 'number',
            default: 5,
        }),
        periodDigestMinCalls: setting({
            code: 'period_digest_min_calls',
            name: 'Итоги периода: разобранных звонков для новых рекомендаций',
            description:
                'Если у менеджера за период разобрано меньше звонков, итоги ' +
                'по нему всё равно приходят — с числами и пометкой «мало ' +
                'данных», но новых рекомендаций нет: на нескольких звонках ' +
                'выводы случайны. Прошлые рекомендации оцениваются как ' +
                'обычно.',
            type: 'number',
            default: 5,
        }),
        periodDigestShiftScore: setting({
            code: 'period_digest_shift_score',
            name: 'Итоги периода: заметное изменение оценки, баллов',
            description:
                'На сколько баллов (из 10) должна измениться оценка, чтобы ' +
                'в итогах было «стало лучше» или «стало хуже»; меньше — «без ' +
                'изменений». От этого же числа зависят «выше» и «ниже ' +
                'середины отдела» и цель рекомендации: на два таких шага ' +
                'лучше, чем было. По умолчанию 0,5.',
            type: 'number',
            default: 0.5,
        }),
        periodDigestShiftShare: setting({
            code: 'period_digest_shift_share',
            name: 'Итоги периода: заметное изменение доли, процентных пунктов',
            description:
                'То же для долей — например, доли звонков со следующим шагом ' +
                'и датой. По умолчанию 10: было 40 %, стало 50 % — «стало ' +
                'лучше», стало 45 % — «без изменений».',
            type: 'number',
            default: 10,
        }),
        // --- Разборы звонков: резка длинных записей на куски (19.11.2026).
        // Читает маршрутизатор распознавания (@lib/call-lib, chunking):
        // toTranscriptionChunking — границы и значения по умолчанию.
        callTranscriptionChunksEnabled: setting({
            code: 'call_transcription_chunks_enabled',
            name: 'Разборы звонков: резать длинные звонки на куски',
            description:
                'Длинный звонок (от порога «Длинный звонок — от» в настройках ' +
                'AI портала) режется на куски по несколько минут, и куски ' +
                'распознают бесплатные сервисы портала — VibeCode, свой ' +
                'Whisper. Платный Яндекс распознаёт только кусок, который не ' +
                'распознал никто другой. Целиком час записи бесплатные ' +
                'сервисы не успевают распознать, кусками — успевают. ' +
                'Выключено — длинный звонок, как раньше, целиком уходит ' +
                'распознавателю длинных звонков (обычно Яндексу). По ' +
                'умолчанию выключено.',
            type: 'boolean',
            default: TRANSCRIPTION_CHUNKING_DEFAULTS.enabled,
        }),
        callTranscriptionChunkMinutes: setting({
            code: 'call_transcription_chunk_minutes',
            name: 'Разборы звонков: длина куска, минут',
            description:
                'Сколько минут записи в одном куске. Короче — каждый кусок ' +
                'распознаётся быстрее и реже срывается, но стыков больше. ' +
                'Соседние куски перекрываются на несколько секунд, повтор ' +
                'на стыке убирается. Последний кусок короче трети длины ' +
                'приклеивается к предыдущему. От 2 до 10, по умолчанию 5.',
            type: 'number',
            default: TRANSCRIPTION_CHUNKING_DEFAULTS.chunkMinutes,
        }),
        callTranscriptionChunkParallel: setting({
            code: 'call_transcription_chunk_parallel',
            name: 'Разборы звонков: сколько кусков одновременно',
            description:
                'Сколько кусков одного звонка распознаются одновременно. ' +
                'Больше — звонок готов быстрее, но бесплатный сервис чаще ' +
                'отвечает «слишком много запросов», и кусок уходит ' +
                'запасному. От 1 до 6, по умолчанию 3.',
            type: 'number',
            default: TRANSCRIPTION_CHUNKING_DEFAULTS.parallel,
        }),
        // --- ИНН: старые поля портала (владелец 26.11.2026, gsirk: ИНН
        // лежит в своих полях «ИНН (new)», «ИНН организации»). Читает
        // вкладка «ИНН» (@lib/portal-lib/pbx-inn) при каждом открытии.
        innLegacyFieldsDeal: setting({
            code: 'inn_legacy_fields_deal',
            name: 'ИНН: старые поля сделки',
            description:
                'Свои поля портала в сделке, где уже записан ИНН (например, ' +
                '«ИНН (new)», «ИНН организации»). ИНН из них показывается ' +
                'вариантом «из карточки сделки» в выборе ИНН договора. Если ' +
                'в сделке и компании текущий ИНН пуст, а в этих полях ' +
                'ровно один ИНН — он становится текущим сам. Поля только ' +
                'читаются, ничего в них не пишется. Пусто — не читаются.',
            type: 'string',
            default: '',
            pick: 'bitrix-deal-fields',
        }),
        innLegacyFieldsCompany: setting({
            code: 'inn_legacy_fields_company',
            name: 'ИНН: старые поля компании',
            description:
                'Свои поля портала в компании, где уже записан ИНН. ИНН из ' +
                'них показывается вариантом «из карточки компании»; в одном ' +
                'поле может быть несколько ИНН через запятую — каждый станет ' +
                'вариантом. Текущим сам становится, только если в старых ' +
                'полях сделки пусто, а здесь ровно один ИНН. Поля только ' +
                'читаются. Пусто — не читаются.',
            type: 'string',
            default: '',
            pick: 'bitrix-company-fields',
        }),
        innLegacyFieldsLead: setting({
            code: 'inn_legacy_fields_lead',
            name: 'ИНН: старые поля заявки (лида)',
            description:
                'Свои поля портала в лиде, где уже записан ИНН. ИНН из них ' +
                'показывается вариантом «из заявки». Поля только читаются. ' +
                'Пусто — не читаются.',
            type: 'string',
            default: '',
            pick: 'bitrix-lead-fields',
        }),
    },
    [EnumPortalAppCode.konstructor]: {
        zakupkiEnabled: setting({
            code: 'zakupki_enabled',
            name: '«3 КП для торгов»',
            description:
                'Показывать в конструкторе блок «3 КП для торгов»: КП от двух ' +
                'вымышленных поставщиков рядом с нашим (zakupki-offer). ' +
                'В легаси было включено только на april-garant.bitrix24.ru.',
            type: 'boolean',
            default: false,
        }),
        // --- Строгость предупреждений о составе комплекта: две группы
        // (наполнение, Legal Tech) × два отдела. Отдел конструктор берёт из
        // воронки сделки. Сотрудник может выбрать свою строгость в настройках
        // конструктора, тогда портальная для него не действует.
        alertLevelFillingSales: setting({
            code: 'alert_level_filling_sales',
            name: 'Ошибки наполнения: отдел продаж',
            description:
                'Как показывать менеджеру отдела продаж ошибки наполнения: ' +
                'вес комплекта, правки неизменяемого комплекта, число пакетов ' +
                'ЭР, академия под другой срок. «Предупреждения» — жёлтым, как ' +
                'было. «Ошибки» — красным с пульсацией, работа не ' +
                'останавливается. «Не пропускать» — ещё и закрыты следующие ' +
                'шаги, пока ошибка не исправлена. В экспресс-счёте шаги ' +
                'открыты всегда: наполнение там не выбирают.',
            type: 'string',
            default: KONSTRUCTOR_ALERT_LEVEL_DEFAULT,
            options: KONSTRUCTOR_ALERT_LEVEL_OPTIONS,
        }),
        alertLevelFillingService: setting({
            code: 'alert_level_filling_service',
            name: 'Ошибки наполнения: отдел сервиса',
            description:
                'То же для отдела сервиса: действует в сделках сервисной ' +
                'воронки.',
            type: 'string',
            default: KONSTRUCTOR_ALERT_LEVEL_DEFAULT,
            options: KONSTRUCTOR_ALERT_LEVEL_OPTIONS,
        }),
        alertLevelLtSales: setting({
            code: 'alert_level_lt_sales',
            name: 'Ошибки Legal Tech: отдел продаж',
            description:
                'Как показывать менеджеру отдела продаж несобранные пакеты ' +
                'Legal Tech: вес без пакета в каталоге, пустой пакет, пакет ' +
                'только для сервиса. Варианты те же, что у наполнения. Советы ' +
                '(«можно добавить ещё», «нестандартно») всегда остаются ' +
                'жёлтыми и шаги не закрывают.',
            type: 'string',
            default: KONSTRUCTOR_ALERT_LEVEL_DEFAULT,
            options: KONSTRUCTOR_ALERT_LEVEL_OPTIONS,
        }),
        alertLevelLtService: setting({
            code: 'alert_level_lt_service',
            name: 'Ошибки Legal Tech: отдел сервиса',
            description:
                'То же для отдела сервиса: действует в сделках сервисной ' +
                'воронки.',
            type: 'string',
            default: KONSTRUCTOR_ALERT_LEVEL_DEFAULT,
            options: KONSTRUCTOR_ALERT_LEVEL_OPTIONS,
        }),
        // --- Экран «Отчёт о поставке»: состав полей и обязательность.
        supplyReportCompanyFields: setting({
            code: 'supply_report_company_fields',
            name: 'Отчёт о поставке: поля компании',
            description:
                'Отмеченные поля компании появляются на экране «Отчёт о ' +
                'поставке» блоком «Клиент», значения сразу пишутся в ' +
                'компанию. Ничего не отмечено — блока нет. В прежнем ' +
                'конструкторе такие поля были только на gsr.bitrix24.ru.',
            type: 'string',
            default: '',
            isList: true,
            options: SUPPLY_REPORT_COMPANY_OPTIONS,
        }),
        supplyReportFieldsHidden: setting({
            code: 'supply_report_fields_hidden',
            name: 'Отчёт о поставке: скрытые поля',
            description:
                'Отмеченных полей сделки и формы «Поставка» на экране не ' +
                'будет, и заполнять их не требуется. Значение, которое уже ' +
                'записано в сделке, в отчёт попадает как раньше.',
            type: 'string',
            default: '',
            isList: true,
            options: SUPPLY_REPORT_HIDEABLE_OPTIONS,
        }),
        supplyReportFieldsRequired: setting({
            code: 'supply_report_fields_required',
            name: 'Отчёт о поставке: обязательные поля',
            description:
                'Поля со звёздочкой. Пустое обязательное поле видно в списке ' +
                'готовности и под кнопкой «Сформировать отчёт». Файл и номер ' +
                'договора или счёта требуются, только когда на вопрос ' +
                '«Создавался ли…» ответили «Да». Обязательность, заданная у ' +
                'шаблона отчёта в Word, сильнее этой настройки.',
            type: 'string',
            default: SUPPLY_REPORT_REQUIRED_DEFAULT,
            isList: true,
            options: SUPPLY_REPORT_REQUIRED_OPTIONS,
        }),
        supplyReportRequiredMode: setting({
            code: 'supply_report_required_mode',
            name: 'Отчёт о поставке: пустые обязательные поля',
            description:
                'Что делать, пока обязательные поля не заполнены. ' +
                '«Предупреждать» — отчёт формируется, пустые поля названы ' +
                'под кнопкой. «Не пропускать» — кнопка закрыта, пока поля не ' +
                'заполнены. Реквизиты клиента и контакты кнопку не закрывают ' +
                'при любом варианте.',
            type: 'string',
            default: SUPPLY_REPORT_REQUIRED_MODE_DEFAULT,
            options: SUPPLY_REPORT_REQUIRED_MODE_OPTIONS,
        }),
        // --- Подстраховка сервисной сделки после поставки (крон
        // konstructor-init-deal-rescue в supply/init-deal). Робот заявки RPA
        // «Поставка» ставит «Отправлена в очередь» и зовёт supply/init-deal;
        // не дошёл вызов или джоба упала — заявка закрыта без сделки.
        // Крон перезапускает такие заявки той же джобой.
        initDealRescueEnabled: setting({
            code: 'init_deal_rescue_enabled',
            name: 'Подстраховка сервисной сделки после поставки',
            description:
                'Крон каждые 15 минут ищет заявки RPA «Поставка», у которых ' +
                'есть «Отправлена в очередь», а «Сделка заведена» пуста дольше ' +
                'паузы, и перезапускает создание сервисной сделки. Повтор не ' +
                'задваивает сделку: её id записан в заявку («Сервисная ' +
                'сделка»), шаги отмечены в журнале. Нужны поля подстраховки на ' +
                'RPA и робот, который ставит отметку перед вебхуком.',
            type: 'boolean',
            default: false,
        }),
        initDealRescueDryRun: setting({
            code: 'init_deal_rescue_dry_run',
            name: 'Подстраховка сервисной сделки: холостой ход',
            description:
                'Зависшие заявки находим и сообщаем о каждой один раз (лог и ' +
                'Telegram), но не перезапускаем. По умолчанию включён: первые ' +
                'дни смотрим, кого крон перезапустил бы, потом выключаем.',
            type: 'boolean',
            default: true,
        }),
        initDealRescueGraceMinutes: setting({
            code: 'init_deal_rescue_grace_minutes',
            name: 'Подстраховка сервисной сделки: пауза, минут',
            description:
                'Сколько минут после «Отправлена в очередь» джоба доделывает ' +
                'сделку сама (с её повторами), прежде чем крон сочтёт заявку ' +
                'зависшей.',
            type: 'number',
            default: 15,
        }),
        initDealRescueLookbackHours: setting({
            code: 'init_deal_rescue_lookback_hours',
            name: 'Подстраховка сервисной сделки: окно, часов',
            description:
                'Насколько старые отметки «Отправлена в очередь» крон ещё ' +
                'рассматривает. Старше — давний сбой: сделку за это время могли ' +
                'завести руками, такие заявки только пишутся в лог.',
            type: 'number',
            default: 72,
        }),
        initDealRescueMaxPerRun: setting({
            code: 'init_deal_rescue_max_per_run',
            name: 'Подстраховка сервисной сделки: лимит за прогон',
            description:
                'Максимум заявок за один тик крона — защита от лавины после ' +
                'долгого простоя; остальные подождут следующего тика.',
            type: 'number',
            default: 10,
        }),
        supplyLightHandoverEnabled: setting({
            code: 'supply_light_handover_enabled',
            name: 'Передача в сервис без заявки',
            description:
                'После отчёта о поставке с галочкой «Запустить процесс ' +
                'поставки» конструктор открывает окно «Передать в отдел ' +
                'сервиса»: рег. лист (компания), id комплектов в АРМ (сделка) ' +
                'и менеджер ОС (обязательный). Сервисная сделка создаётся ' +
                'сразу, заявка RPA «Поставка» не заводится, поэтому задачи ' +
                '«Поставка» и «Первичное обучение» не ставятся. Работает в ' +
                'сделках отдела продаж; перезаключение по-прежнему идёт ' +
                'заявкой. Выключено: поставка идёт через заявку RPA.',
            type: 'boolean',
            default: false,
        }),
        // --- Счета (модуль konstructor-invoice): журнал выданных счетов,
        // вкладка «Счета» в конструкторе и приём оплат из 1С бухгалтера.
        // Журнал пишется, если включена хотя бы одна из двух настроек;
        // доступ 1С к API держится строго на onec_invoices_enabled.
        konstructorInvoicesEnabled: setting({
            code: 'konstructor_invoices_enabled',
            name: 'Счета в конструкторе: журнал и вкладка',
            description:
                'Журнал выданных счетов и вкладка «Счета» в конструкторе. ' +
                'Включено — каждый сформированный счёт записывается в журнал ' +
                '(номер, сделка, вариант, комплект, строки, ссылка на файл), ' +
                'менеджер видит все версии счетов по сделке и варианту, может ' +
                'аннулировать, вернуть и удалить счёт; сторож номера счёта ' +
                'следит, чтобы один номер не достался двум разным составам. ' +
                'Приём оплат из 1С включается отдельной настройкой.',
            type: 'boolean',
            default: false,
        }),
        onecInvoicesEnabled: setting({
            code: 'onec_invoices_enabled',
            name: 'Счета и оплаты из 1С',
            description:
                'Доступ 1С к счетам и поток оплат. Включено — 1С получает ' +
                'счета портала и присылает оплаты, оплата находит по журналу ' +
                'сделку и комплект, счёт получает статус «оплачен». Нужен ключ ' +
                'обмена 1С в ключах портала. Журнал счетов пишется при ' +
                'включении этой настройки или «Счета в конструкторе».',
            type: 'boolean',
            default: false,
        }),
        requisitesLookupEnabled: setting({
            code: 'requisites_lookup_enabled',
            name: 'Реквизиты по ИНН (DaData)',
            description:
                'Кнопка «Заполнить по ИНН» и поиск банка по БИК в форме ' +
                'реквизитов клиента в конструкторе. Включено: менеджер вводит ' +
                'ИНН (или ОГРН), и название, КПП, ОГРН, адрес и руководитель ' +
                'подставляются из открытого реестра через DaData; по БИК ' +
                'подставляются название банка и корреспондентский счёт. ' +
                'Ключ DaData общий на систему, задаётся в админке в настройках ' +
                'приложения (группа «DaData»). Выключено: форма заполняется ' +
                'вручную.',
            type: 'boolean',
            default: false,
        }),
        invoicePayLinkEnabled: setting({
            code: 'invoice_pay_link_enabled',
            name: 'Ссылка на оплату счёта для физлиц',
            description:
                'Во вкладке «Счета» у счёта физического лица появляется ' +
                'кнопка «Ссылка на оплату»: менеджер вводит e-mail клиента ' +
                '(он нужен для чека), и сервер оплат СБП выдаёт постоянную ' +
                'ссылку на оплату остатка по счёту; ссылка пишется в ' +
                'таймлайн сделки. Счёт и журнал от ссылки не зависят: если ' +
                'сервис оплат не отвечает, счёт остаётся как был. ' +
                'Организация на сервере оплат выбирается по ИНН поставщика ' +
                'счёта. Выключено: кнопки нет, ручка отвечает отказом.',
            type: 'boolean',
            default: false,
        }),
        invoicePaySiteKeys: setting({
            code: 'invoice_pay_link_site_keys',
            name:
                'JSON соответствия ИНН поставщика и организации сервера ' +
                'оплат: {"2629006843":"april","1515906172":"kavkaz",' +
                '"262900156801":"ip"}',
            description:
                'Необязательное переопределение. Ключ — ИНН поставщика ' +
                'счёта (цифры), значение — организация на сервере оплат: ' +
                'april, kavkaz или ip. Записи из этой настройки дополняют ' +
                'встроенную карту (ООО «Апрель», ООО «Гарант-Кавказ», ИП ' +
                'Савчук) и перекрывают её при совпадении ИНН. Пусто или ' +
                'битый JSON: действует встроенная карта. Поставщика нет в ' +
                'карте: ссылка на оплату по его счетам недоступна.',
            type: 'string',
            default: '',
            editor: 'json',
        }),
        onecInvoicesKeepIssuedMonths: setting({
            code: 'onec_invoices_keep_issued_months',
            name: 'Счета 1С: хранить неоплаченные, месяцев',
            description:
                'Сколько месяцев журнал хранит счета без оплаты. Старше — ' +
                'удаляются: варианты и переделки, которые так и не оплатили. ' +
                'Оплата по удалённому счёту не теряется, она попадёт в ' +
                '«нераспознанные».',
            type: 'number',
            default: 6,
        }),
        onecInvoicesKeepPaidMonths: setting({
            code: 'onec_invoices_keep_paid_months',
            name: 'Счета 1С: хранить оплаченные, месяцев',
            description:
                'Сколько месяцев журнал хранит оплаченные счета. Отметка об ' +
                'оплате к этому времени уже стоит в сделке.',
            type: 'number',
            default: 24,
        }),
    },
    [EnumPortalAppCode.skap]: {
        enabled: setting({
            code: 'enabled',
            name: 'Импорт СКАП включён',
            description:
                'Крон сканирует папку «СКАП» на Диске группы Сервиса и ' +
                'импортирует выгрузки в смарт-процесс «СКАП».',
            type: 'boolean',
            default: false,
        }),
        contactTasksEnabled: setting({
            code: 'contact_tasks_enabled',
            name: 'Сводные задачи по контактам',
            description:
                'Раз в неделю (пн 09:00 МСК) ставить ответственным сводные ' +
                'задачи «СКАП: проверьте созданные контакты» по контактам, ' +
                'автосозданным импортом. ВЫКЛЮЧЕНО по умолчанию: включение ' +
                'самого импорта задач НЕ создаёт (инцидент 12.08.2026 — ' +
                'задачи ставились неожиданно для владельца).',
            type: 'boolean',
            default: false,
        }),
        groupId: setting({
            code: 'group_id',
            name: 'Группа (override)',
            description:
                'Bitrix ID рабочей группы с папкой загрузок. 0 — брать ' +
                'группу отдела сервиса из PortalDB (callings, group=service).',
            type: 'number',
            default: 0,
        }),
        folderId: setting({
            code: 'folder_id',
            name: 'Папка на Диске (кэш)',
            description:
                'ID папки «СКАП. Загрузка» на Диске группы. 0 — найти/' +
                'создать по имени и запомнить.',
            type: 'number',
            default: 0,
        }),
        folderUrl: setting({
            code: 'folder_url',
            name: 'Ссылка на папку (кэш)',
            description:
                'URL папки «СКАП. Загрузка» на Диске — ссылка «Хранилище ' +
                'СКАП» рядом с кнопкой «пересчитать» на фронте. Заполняется ' +
                'автоматически при первом прогоне.',
            type: 'string',
            default: '',
        }),
        scanIntervalMinutes: setting({
            code: 'scan_interval_minutes',
            name: 'Интервал скана, мин',
            description:
                'Крон тикает часто, но портал сканируется не чаще этого ' +
                'интервала. На обкатке — 60; после выравнивания можно ' +
                '10080 (раз в неделю).',
            type: 'number',
            default: 60,
        }),
        maxRunMinutes: setting({
            code: 'max_run_minutes',
            name: 'Тайм-бюджет прогона, мин',
            description:
                'Максимум непрерывной работы одного прогона (требование ' +
                '«не более 3 часов»). Недообработанные файлы уйдут в ' +
                'следующий тик.',
            type: 'number',
            default: 180,
        }),
        maxFilesPerRun: setting({
            code: 'max_files_per_run',
            name: 'Файлов за прогон',
            description:
                'Максимум файлов, обрабатываемых за один прогон (защита ' +
                'от лавины при заливке многолетней истории).',
            type: 'number',
            default: 10,
        }),
        maxHistoryYears: setting({
            code: 'max_history_years',
            name: 'Глубина истории, лет',
            description:
                'Месяцы старше этого лимита не импортируются ' +
                '(skipped_too_old). 0 — без лимита.',
            type: 'number',
            default: 3,
        }),
        notifyUserIds: setting({
            code: 'notify_user_ids',
            name: 'Получатели уведомлений',
            description:
                'Bitrix ID сотрудников для сводки прогона в портале ' +
                '(im-notify), через запятую: «1, 42, 107». Пусто — не ' +
                'уведомлять. Telegram-дайджест идёт отдельно в админ-чат ' +
                'бэка (логгер-транспорт).',
            type: 'string',
            default: '',
            pick: 'bitrix-users',
        }),
        digestLevel: setting({
            code: 'digest_level',
            name: 'Telegram-дайджест',
            description:
                'Когда слать сводку прогона в Telegram: all — каждый ' +
                'прогон с работой, errors — только при проблемах, off — ' +
                'не слать.',
            type: 'string',
            default: 'all',
        }),
    },
    [EnumPortalAppCode.eventService]: {
        // --- Сервисные сигналы (модуль service-signals): крон вместо
        // отправщика из Битрикса, решение владельца 28.12.2026.
        signalsEnabled: setting({
            code: 'signals_enabled',
            name: 'Фоновая обработка Сервисных сигналов',
            description:
                'Каждые 10 минут сервер сам находит новые задачи «Сервисный ' +
                'сигнал», связывает их с контактом и сервисной сделкой и ' +
                'пишет строку «Создан» в список «ОРК История». Отправка ' +
                'задач из Битрикса к нам при этом не нужна. Начните с режима ' +
                '«только посчитать».',
            type: 'boolean',
            default: false,
        }),
        signalsDryRun: setting({
            code: 'signals_dry_run',
            name: 'Сервисные сигналы: только посчитать, без записи',
            description:
                'Сигналы находим и разбираем, сводка приходит в Telegram, но ' +
                'в Битрикс ничего не пишем: ни связи задачи, ни строку ' +
                'истории. По умолчанию включено: сначала сверяем сводку с ' +
                'задачами, потом выключаем.',
            type: 'boolean',
            default: true,
        }),
        signalsTaskGroupIds: setting({
            code: 'signals_task_group_ids',
            name: 'Группы задач сервисных сигналов',
            description:
                'Рабочие группы Битрикс24, куда приходят задачи «Сервисный ' +
                'сигнал». Групп может быть несколько. Не выбраны — на gsr и ' +
                'april-garant действует прежняя группа, на остальных ' +
                'порталах сигналы не обрабатываются.',
            type: 'string',
            default: '',
            pick: 'bitrix-groups',
        }),
        signalsLookbackHours: setting({
            code: 'signals_lookback_hours',
            name: 'Сервисные сигналы: за сколько часов искать',
            description:
                'Насколько старые задачи ещё обрабатываются. Этим же окном ' +
                'догоняются пропуски после простоя сервера или Битрикса: ' +
                'обработанные раньше задачи второй раз не записываются.',
            type: 'number',
            default: 72,
        }),
        // --- Расписания по сервисным сделкам. Пока настройка на портале не
        // задана, действует прежний порядок: только gsr.
        dealStagesEnabled: setting({
            code: 'deal_stages_enabled',
            name: 'Перенос сервисных сделок по стадиям',
            description:
                'Каждые 5 часов сервисная сделка переходит на стадию по ' +
                'сроку до конца договора: в работе, полгода, три месяца, ' +
                'месяц, две недели. Не задано — работает только на gsr.',
            type: 'boolean',
            default: false,
        }),
        dealCheckEnabled: setting({
            code: 'deal_check_enabled',
            name: 'Пятничная проверка сервисных сделок',
            description:
                'По пятницам в 15:00 сервисные сделки проверяются на дубли и ' +
                'ошибки в заполнении, предупреждения приходят в Битрикс24. ' +
                'Не задано — работает только на gsr.',
            type: 'boolean',
            default: false,
        }),
        dealCheckReportUserIds: setting({
            code: 'deal_check_report_user_ids',
            name: 'Кому приходит сводка пятничной проверки',
            description:
                'Сотрудники, которые получают общую сводку по всем ' +
                'ответственным. Пусто — на gsr сводка идёт прежнему ' +
                'получателю, на остальных порталах никому.',
            type: 'string',
            default: '',
            pick: 'bitrix-users',
        }),
        actsRefreshEnabled: setting({
            code: 'acts_refresh_enabled',
            name: 'Пересчёт актов по четвергам',
            description:
                'По четвергам в 20:25 пересчитываются акты сервисных сделок ' +
                'и ставятся задачи ответственным. Не задано — работает ' +
                'только на gsr.',
            type: 'boolean',
            default: false,
        }),
    },
} as const;

export type PortalAppSettingsSchema = typeof PORTAL_APP_SETTINGS_SCHEMA;

/** TS-тип значения по типу дескриптора. */
type ValueOfType<T extends PortalAppSettingType> = T extends 'boolean'
    ? boolean
    : T extends 'number'
      ? number
      : string;

/** Значения настроек приложения (дефолты слиты с сохранённым в БД). */
export type PortalAppSettingsValues<App extends EnumPortalAppCode> = {
    [K in keyof PortalAppSettingsSchema[App]]: PortalAppSettingsSchema[App][K] extends PortalAppSettingDescriptor<
        infer TType,
        unknown
    >
        ? ValueOfType<TType>
        : never;
};

/**
 * Частичное обновление значений приложения (admin): отсутствие ключа =
 * «не трогать», явный null = «сбросить на дефолт кода» (ключ удаляется
 * из JSON портала).
 */
export type PortalAppSettingsPatch<App extends EnumPortalAppCode> = {
    [K in keyof PortalAppSettingsValues<App>]?:
        | PortalAppSettingsValues<App>[K]
        | null;
};

/** Дефолты приложения из схемы (то, что действует без строки в БД). */
export function getPortalAppDefaults<App extends EnumPortalAppCode>(
    app: App,
): PortalAppSettingsValues<App> {
    const schema = PORTAL_APP_SETTINGS_SCHEMA[app];
    const values: Record<string, unknown> = {};
    for (const key of Object.keys(schema)) {
        values[key] = (schema as Record<string, PortalAppSettingDescriptor>)[
            key
        ].default;
    }
    return values as PortalAppSettingsValues<App>;
}

/**
 * Ключи, РЕАЛЬНО заданные на портале: те, что лежат в JSON-записи
 * (`portal_app_settings.settings`, snake_case-коды) и совпали по типу с
 * дескриптором. Единственное определение признака «задано на портале» —
 * им пользуются и сервис (что отдать фрейму), и админка (бэйдж
 * «настроено»), чтобы два места не разошлись.
 *
 * Совпадение типа входит в признак НАРОЧНО: значение чужого типа `merge`
 * не применяет — действует дефолт кода, — и назвать такой ключ заданным
 * значило бы соврать фрейму: он принял бы дефолт за решение владельца.
 *
 * Наружу уезжают camelCase-ключи схемы, а не snake_case-коды: значения в
 * ответе тоже лежат под ключами схемы.
 */
export function getStoredAppSettingKeys(
    app: EnumPortalAppCode,
    settings: Record<string, unknown>,
): string[] {
    const schema = PORTAL_APP_SETTINGS_SCHEMA[app] as Record<
        string,
        PortalAppSettingDescriptor
    >;
    const keys: string[] = [];
    for (const [key, descriptor] of Object.entries(schema)) {
        const raw = settings[descriptor.code];
        if (raw !== undefined && typeof raw === descriptor.type) {
            keys.push(key);
        }
    }
    return keys;
}
