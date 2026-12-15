/**
 * Планы по дням (настройка kpi-sales `report_plans_by_day`, этап 3 плана
 * «Показатели KPI по дням»): коды сроков норм, доли дня, причины
 * отсутствия и пределы. Единственное место этих кодов — DTO, расчёт и
 * справка берут их отсюда.
 */
import { createEnumObject } from '@lib/portal-lib/pbx-domain/field/type/pbx-field-type.util';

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
/** Сотрудников в одном запросе плана. */
export const PLAN_PERIOD_MAX_USERS = 500;

/** Шум плавающей точки срезается на этом знаке (хранение — без округления). */
export const PLAN_RESULT_PRECISION = 1e6;

/** Кэш расчёта: недолгий, сбрасывается при любой правке норм, дней, правок. */
export const PLAN_DAYS_CACHE_PREFIX = 'kpi-plans';
export const PLAN_DAYS_CACHE_TTL_SECONDS = 120;

/** Замок разового переноса полей пользователя в нормы. */
export const PLAN_LEGACY_IMPORT_LOCK_TTL_MS = 5 * 60 * 1000;
/** Сколько ждать чужой перенос, прежде чем ответить ошибкой. */
export const PLAN_LEGACY_IMPORT_WAIT_MS = 30 * 1000;
export const PLAN_LEGACY_IMPORT_POLL_MS = 1000;

/**
 * Зеркало в поля на смене месяца: проверка раз в сутки в 02:40 UTC (утро
 * по Москве и востоку, не в час пик 07:30–08:30 МСК); отметка месяца
 * живёт дольше месяца.
 */
export const PLAN_MIRROR_REFRESH_CRON = '0 40 2 * * *';
export const PLAN_MIRROR_MONTH_MARK_TTL_SECONDS = 40 * 24 * 60 * 60;

/** Тег журнала планов по дням. */
export const PLAN_DAYS_LOG_TAG = '[plans-by-day]';

/** Текст ответа ручек при выключенной настройке. */
export const PLAN_DAYS_DISABLED_MESSAGE =
    'На портале планы по дням выключены (настройка report_plans_by_day) — ' +
    'планы ведутся в полях пользователя, как раньше.';
