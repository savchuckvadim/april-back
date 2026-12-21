/**
 * Планы по дням (настройка kpi-sales `report_plans_by_day`, этап 3 плана
 * «Показатели KPI по дням»): коды сроков норм, доли дня, причины
 * отсутствия и пределы. Единственное место этих кодов — DTO, расчёт и
 * справка берут их отсюда.
 */
import { createEnumObject } from '@lib/portal-lib/pbx-domain/field/type/pbx-field-type.util';
import type { PlanPeriodType } from '../../constants/plan-indicators.const';

/** Срок нормы: на сколько дней задано значение (kpi_plan_norms.period_unit). */
export const PLAN_NORM_PERIOD_UNITS = [
    'day',
    'week',
    'month',
    'quarter',
    'year',
] as const;
export type PlanNormPeriodUnit = (typeof PLAN_NORM_PERIOD_UNITS)[number];
export const PLAN_NORM_PERIOD_UNIT = Object.freeze(
    createEnumObject(PLAN_NORM_PERIOD_UNITS),
);

export const isPlanNormPeriodUnit = (
    value: unknown,
): value is PlanNormPeriodUnit =>
    (PLAN_NORM_PERIOD_UNITS as readonly unknown[]).includes(value);

/** Доля рабочего дня сотрудника: не было, полдня, был (нет строки — был). */
export const PLAN_DAY_SHARES = [0, 0.5, 1] as const;
export type PlanDayShare = (typeof PLAN_DAY_SHARES)[number];
export const PLAN_DAY_FULL_SHARE: PlanDayShare = 1;

/** Причина отметки дня (kpi_plan_days.reason, до 32 знаков). */
export const PLAN_DAY_REASONS = [
    'sick',
    'vacation',
    'training',
    'business_trip',
    'day_off',
    'other',
] as const;
export type PlanDayReason = (typeof PLAN_DAY_REASONS)[number];

/** Названия причин для экрана календаря. */
export const PLAN_DAY_REASON_NAMES = {
    sick: 'Болел',
    vacation: 'Отпуск',
    training: 'Обучение',
    business_trip: 'Командировка',
    day_off: 'Отгул',
    other: 'Другое',
} as const satisfies Record<PlanDayReason, string>;

/**
 * «Начало времён»: valid_from норм, перенесённых из полей пользователя.
 * Норма с этой даты действует для любого прошлого периода, поэтому
 * прошлые месяцы после переноса считаются так же, как до него.
 */
export const PLAN_NORMS_BEGINNING = '2000-01-01';

/** Значение нормы и правки — DECIMAL(14,2): не больше 12 знаков до точки. */
export const PLAN_VALUE_MAX = 999_999_999_999.99;
/** Знаков после точки у значения нормы и правки (DECIMAL(14,2)). */
export const PLAN_VALUE_DECIMALS = 2;

/**
 * Потолок Bitrix ID сотрудника и значения поля плана: integer-поле Битрикса
 * и Int в Prisma (2³¹ − 1). Старое окно планов (`targets/save`), журнал его
 * сохранений и первый перенос полей больше не принимают — иначе одна
 * строка ломала бы применение журнала всему порталу.
 */
export const PLAN_INT_MAX = 2_147_483_647;

/** Bitrix ID сотрудника в пределах integer: целое от 1 до 2³¹ − 1. */
export const isPlanUserId = (value: unknown): value is number =>
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value > 0 &&
    value <= PLAN_INT_MAX;

/** Значение поля плана в пределах integer-поля: конечное от 0 до 2³¹ − 1. */
export const isPlanFieldValue = (value: unknown): value is number =>
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= PLAN_INT_MAX;

/**
 * Значение поля задаёт план: больше нуля и в пределах integer-поля. Пусто
 * и 0 — плана нет (первый перенос и журнал смены периода нормы не
 * заводят).
 */
export const isPlannedFieldValue = (value: unknown): value is number =>
    isPlanFieldValue(value) && value > 0;

/**
 * Значение нормы на срок — не больше потолка integer-поля плана (2³¹ − 1):
 * норма срока «месяц / квартал / год» помещается в поле, куда её пишет
 * зеркало (прежние поля больше и не держали). Дневная и недельная норма
 * за год всё же может перерасти поле — такое значение зеркало не пишет
 * (warn и тревога), остальное пишет.
 */
export const PLAN_NORM_VALUE_MAX = PLAN_INT_MAX;

/** Длина причины дня и комментариев (колонки kpi_plan_days / overrides). */
export const PLAN_DAY_TEXT_LIMITS = {
    reason: 32,
    dayComment: 1000,
    overrideComment: 255,
} as const;

/** Самый длинный период одного запроса плана (дней включительно). */
export const PLAN_PERIOD_MAX_DAYS = 1100;
/** Самый длинный период с разбивкой по дням (дней включительно). */
export const PLAN_PERIOD_BY_DAY_MAX_DAYS = 400;
/** Календарь месяца: не больше одного месяца за запрос (дней включительно). */
export const PLAN_CALENDAR_MAX_DAYS = 31;
/** Предел ячеек «сотрудник × день × показатель» ответа с разбивкой по дням. */
export const PLAN_PERIOD_BY_DAY_MAX_CELLS = 150_000;
/** Ответы больше стольких ячеек не кэшируются (тяжёлые и редкие). */
export const PLAN_CACHE_MAX_CELLS = 20_000;
/** Сотрудников в одном запросе плана. */
export const PLAN_PERIOD_MAX_USERS = 500;
/**
 * Сотрудников в одном добавлении нормы списком (norms/add, userIds): все
 * версии пишутся одной транзакцией.
 */
export const PLAN_NORM_ADD_USERS_MAX = 500;

/** Шум плавающей точки срезается на этом знаке (хранение — без округления). */
export const PLAN_RESULT_PRECISION = 1e6;

/** Кэш расчёта: недолгий, сбрасывается при любой правке норм, дней, правок. */
export const PLAN_DAYS_CACHE_PREFIX = 'kpi-plans';
export const PLAN_DAYS_CACHE_TTL_SECONDS = 120;

/**
 * Строки-сентинели состояния планов по дням в report_settings (bxUserId):
 * конфиг планов — 0, отметка первого переноса полей — -1, журнал
 * сохранений старым окном планов — -3 (каждое сохранение — своя строка:
 * запись без read-modify-write; применение удаляет свои строки в одной
 * транзакции с созданием норм). Реальные Bitrix id ≥ 1.
 */
export const PLAN_STATE_SENTINEL_BX_USER_ID = {
    sync: -1,
    journal: -3,
} as const;
export const PLAN_STATE_VERSION = 1;

/** Ключи Redis планов по дням (префиксы; домен и прочее — через двоеточие). */
export const PLAN_LEGACY_IMPORT_LOCK_PREFIX = 'kpi-plans:legacy-import';
export const PLAN_MIRROR_LOCK_PREFIX = 'kpi-plans:mirror-lock';
/** Номер круга задач зеркала портала (jobId задачи — по порталу и кругу). */
export const PLAN_MIRROR_ROUND_PREFIX = 'kpi-plans:mirror-round';
/** Момент первого отказа календаря зеркала портала (окно до тревоги). */
export const PLAN_MIRROR_CALENDAR_SINCE_PREFIX =
    'kpi-plans:mirror-calendar-since';

/**
 * Домен в ключах Redis и jobId: без пробелов по краям и в нижнем регистре —
 * «Alfacentr.bitrix24.ru» и «alfacentr.bitrix24.ru» делят один замок, круг
 * и задачу зеркала.
 */
export const planDomainKey = (domain: string): string =>
    domain.trim().toLowerCase();

/** Замок первого переноса полей портала. */
export const planLegacyImportLockKey = (domain: string): string =>
    `${PLAN_LEGACY_IMPORT_LOCK_PREFIX}:${planDomainKey(domain)}`;
/** Замок зеркала портала — под ним же применяется журнал старых сохранений. */
export const planMirrorLockKey = (domain: string): string =>
    `${PLAN_MIRROR_LOCK_PREFIX}:${planDomainKey(domain)}`;
/** Номер круга задач зеркала портала. */
export const planMirrorRoundKey = (domain: string): string =>
    `${PLAN_MIRROR_ROUND_PREFIX}:${planDomainKey(domain)}`;
/**
 * Момент первого отказа календаря зеркала портала (ISO 8601) — общий для
 * всех задач зеркала портала.
 */
export const planMirrorCalendarSinceKey = (domain: string): string =>
    `${PLAN_MIRROR_CALENDAR_SINCE_PREFIX}:${planDomainKey(domain)}`;

/** Замок разового переноса полей; продлевается на каждой странице. */
export const PLAN_LEGACY_IMPORT_LOCK_TTL_MS = 5 * 60 * 1000;
/** Сколько ждать чужой перенос, прежде чем ответить ошибкой. */
export const PLAN_LEGACY_IMPORT_WAIT_MS = 30 * 1000;
export const PLAN_LEGACY_IMPORT_POLL_MS = 1000;

/**
 * Ночное зеркало в поля: каждую ночь в 02:40 UTC (утро по Москве и
 * востоку, не в час пик 07:30–08:30 МСК) каждому порталу с включёнными
 * планами по дням — только отличия.
 */
export const PLAN_MIRROR_NIGHTLY_CRON = '0 40 2 * * *';
/** Имя крона зеркала (один запуск на кластер). */
export const PLAN_MIRROR_CRON_NAME = 'kpi-plans-mirror-nightly';
/** Замок зеркала портала: расчёт и запись не перетирают друг друга. */
export const PLAN_MIRROR_LOCK_TTL_MS = 5 * 60 * 1000;
/** Замок занят — задача откладывается на столько (без счёта попыток). */
export const PLAN_MIRROR_BUSY_DELAY_MS = 30 * 1000;
/**
 * Календарь РФ только запасной или график портала временно не читается —
 * задача откладывается на 15 минут (без счёта попыток), но не дольше 6
 * часов с первого такого отказа на портале (момент — в Redis, общий для
 * задач портала): дальше одна тревога и окно закрывается (следующий отказ
 * откроет новое), поля догонит ночное зеркало.
 */
export const PLAN_MIRROR_CALENDAR_DELAY_MS = 15 * 60 * 1000;
export const PLAN_MIRROR_CALENDAR_MAX_WAIT_MS = 6 * 60 * 60 * 1000;
/**
 * Момент первого отказа календаря живёт два окна ожидания: идущее окно он
 * держит (тревога — на первой отсрочке после 6 часов, и окно закрывается:
 * ключ удаляется), а брошенный (задачу удалили, сервис остановлен) истечёт
 * сам — следующий сбой не начнётся с давней даты.
 */
export const PLAN_MIRROR_CALENDAR_SINCE_TTL_SECONDS =
    (2 * PLAN_MIRROR_CALENDAR_MAX_WAIT_MS) / 1000;
/** Номер круга живёт дольше любой задачи зеркала. */
export const PLAN_MIRROR_ROUND_TTL_SECONDS = 40 * 24 * 60 * 60;
/** Задача зеркала в очереди: повторы при сбое Битрикса или базы (календарь — откладывание). */
export const PLAN_MIRROR_JOB_OPTIONS = {
    attempts: 5,
    backoff: { type: 'exponential' as const, delay: 30_000 },
    removeOnComplete: true,
    removeOnFail: true,
};
/** Сотрудников в одном чтении полей `user.get` по ID (страница Битрикса). */
export const PLAN_FIELDS_READ_CHUNK = 50;

/** Тег журнала планов по дням. */
export const PLAN_DAYS_LOG_TAG = '[plans-by-day]';

/** Текст ответа ручек при выключенной настройке. */
export const PLAN_DAYS_DISABLED_MESSAGE =
    'На портале планы по дням выключены (настройка report_plans_by_day) — ' +
    'планы ведутся в полях пользователя, как раньше.';

/**
 * Период задания плана из конфига → срок нормы того же периода (журнал
 * старых сохранений: значение поля на месяц, квартал или год становится
 * нормой с тем же сроком).
 */
export const PLAN_PERIOD_TYPE_NORM_UNIT = {
    month: PLAN_NORM_PERIOD_UNIT.month,
    quarter: PLAN_NORM_PERIOD_UNIT.quarter,
    year: PLAN_NORM_PERIOD_UNIT.year,
} as const satisfies Record<PlanPeriodType, PlanNormPeriodUnit>;

/** Текст отказа, когда структура отделов не прочиталась при проверке права. */
export const PLAN_ACCESS_UNAVAILABLE_MESSAGE =
    'Не удалось проверить права, повторите позже';

/** Сотрудник вне периметра того, кто правит. */
export const PLAN_PERIMETER_FORBIDDEN_MESSAGE =
    'Сотрудник не из ваших отделов продаж — его планы правит руководитель ' +
    'его отдела, руководитель над отделами (ЦУП) или суперпользователь April.';

/** Сколько номеров сотрудников вне периметра называть в тексте отказа. */
export const PLAN_PERIMETER_NAMED_USERS_MAX = 10;

/**
 * Нормы списку сотрудников, часть которых вне периметра того, кто правит:
 * кто именно (номера сотрудников в Битриксе, первые 10 и «и ещё N») и что
 * не добавлено никому.
 */
export const planPerimeterUsersForbiddenMessage = (
    outside: readonly number[],
): string => {
    const named = outside.slice(0, PLAN_PERIMETER_NAMED_USERS_MAX).join(', ');
    const rest = outside.length - PLAN_PERIMETER_NAMED_USERS_MAX;
    const more = rest > 0 ? ` и ещё ${rest}` : '';
    return (
        `Не из ваших отделов продаж сотрудники с номерами в Битриксе ` +
        `${named}${more} — их планы правит руководитель их отдела, ` +
        'руководитель над отделами (ЦУП) или суперпользователь April. ' +
        'Нормы не добавлены никому: уберите этих сотрудников из списка.'
    );
};

/** Норма «для всех» — только тому, кто видит всех сотрудников продаж. */
export const PLAN_COMMON_NORM_FORBIDDEN_MESSAGE =
    'Норму «для всех» задаёт тот, кто видит всех сотрудников продаж портала: ' +
    'руководитель над отделами (ЦУП), суперпользователь April или ' +
    'руководитель единственного отдела продаж. Задайте нормы своим ' +
    'сотрудникам лично.';
