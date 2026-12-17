/**
 * Тексты ответа 400 у ограничений DTO планов, которые человек может задеть
 * из формы (нормы, отметки дней, правки числа, календарь, период, старое
 * окно планов): по-русски, без кодов — фронт показывает их как есть. Числа
 * пределов подставляются из констант, а не литералом.
 */
import {
    PLAN_DAY_SHARES,
    PLAN_DAY_TEXT_LIMITS,
    PLAN_INT_MAX,
    PLAN_NORM_ADD_USERS_MAX,
    PLAN_NORM_VALUE_MAX,
    PLAN_VALUE_DECIMALS,
    PLAN_VALUE_MAX,
    type PlanDayShare,
} from './plan-days.const';
import { PLAN_COMMON_NORM_IDS_MAX } from './plan-norm-common.const';

/**
 * Годы дат и месяцев планов — те же, что в `PLAN_DAY_PATTERN` и
 * `PLAN_MONTH_PATTERN` (`dto/plan-days-common.dto.ts`).
 */
export const PLAN_DATE_YEARS = { from: 2000, to: 2100 } as const;

/**
 * Число для текста: тысячи через пробел, дробная часть через запятую —
 * «2 147 483 647», «999 999 999 999,99», «0,5».
 */
export const formatPlanNumber = (value: number): string => {
    const [whole, fraction] = String(value).split('.');
    const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return fraction ? `${grouped},${fraction}` : grouped;
};

/** Как назвать долю дня человеку. */
const PLAN_DAY_SHARE_NAMES = {
    0: 'не было',
    0.5: 'полдня',
    1: 'был',
} as const satisfies Record<PlanDayShare, string>;

/** «0 (не было), 0,5 (полдня), 1 (был)». */
const PLAN_DAY_SHARE_OPTIONS = PLAN_DAY_SHARES.map(
    share => `${formatPlanNumber(share)} (${PLAN_DAY_SHARE_NAMES[share]})`,
).join(', ');

/** «с 2000 по 2100 год». */
const PLAN_YEARS_RANGE = `с ${PLAN_DATE_YEARS.from} по ${PLAN_DATE_YEARS.to} год`;

const notNumber = (subject: string): string =>
    `${subject} — число, не больше ${PLAN_VALUE_DECIMALS} ` +
    'знаков после запятой';

const tooLong = (subject: string, limit: number): string =>
    `${subject} — не длиннее ${formatPlanNumber(limit)} знаков`;

const dayFormat = (subject: string): string =>
    `${subject} — дата в виде ГГГГ-ММ-ДД, ${PLAN_YEARS_RANGE}`;

const noSuchDay = (subject: string): string => `${subject}: такой даты нет`;

export const PLAN_VALIDATION_MESSAGES = {
    /** Норма (norms/add). */
    normValueNumber: notNumber('Норма'),
    normValueMin: 'Норма не может быть отрицательной',
    normValueMax: 'Норма не больше ' + formatPlanNumber(PLAN_NORM_VALUE_MAX),
    normValidFromFormat: dayFormat('Дата начала нормы'),
    normValidFromMissing: noSuchDay('Дата начала нормы'),
    /** Сотрудники нормы списком (norms/add, userIds). */
    normUserIdsList:
        'Сотрудники нормы — список номеров сотрудников в Битриксе, целых ' +
        `от 1 до ${formatPlanNumber(PLAN_INT_MAX)}`,
    normUserIdsEmpty: 'Выберите хотя бы одного сотрудника',
    normUserIdsMax:
        'Не больше ' +
        formatPlanNumber(PLAN_NORM_ADD_USERS_MAX) +
        ' сотрудников за раз',
    normUserIdsWithUserId:
        'Укажите либо одного сотрудника, либо список сотрудников — не то и ' +
        'другое сразу',
    /** Исключения общей нормы (norms/apply-common, keepUserIds). */
    normKeepUserIdsList:
        'Исключения — список номеров сотрудников в Битриксе, целых от 1 до ' +
        formatPlanNumber(PLAN_INT_MAX),
    normKeepUserIdsMax:
        'Исключений — не больше ' +
        formatPlanNumber(PLAN_NORM_ADD_USERS_MAX) +
        ' сотрудников за раз',
    /** Дата общей нормы (norms/apply-common и предпросмотр). */
    commonNormValidFromBeginning:
        'Выберите конкретную дату: с «всегда» общая норма личные нормы не ' +
        'заменит — при одной дате начала важнее личная',
    /** Версии из предпросмотра (expectedReplacedIds, expectedStaysIds). */
    commonNormPreviewIds:
        'Версии из предпросмотра — список номеров версий норм; обновите ' +
        'страницу и откройте «Одну норму для всех» заново',
    commonNormPreviewIdsMax:
        'Версий из предпросмотра — не больше ' +
        formatPlanNumber(PLAN_COMMON_NORM_IDS_MAX),
    /** Будущие личные нормы к удалению (deleteFutureIds). */
    commonNormDeleteIds:
        'Нормы к удалению — список номеров будущих версий из предпросмотра',
    commonNormDeleteIdsMax:
        'Норм к удалению — не больше ' +
        formatPlanNumber(PLAN_COMMON_NORM_IDS_MAX),

    /** Правка числа на день (overrides/save). */
    overrideValueNumber: notNumber('План на день'),
    overrideValueMin: 'План на день не может быть отрицательным',
    overrideValueMax:
        'План на день не больше ' + formatPlanNumber(PLAN_VALUE_MAX),
    overrideComment: tooLong(
        'Комментарий к плану на день',
        PLAN_DAY_TEXT_LIMITS.overrideComment,
    ),

    /** Отметка дня (days/save) и день правки числа. */
    dayShare: `Доля дня — ${PLAN_DAY_SHARE_OPTIONS}`,
    dayComment: tooLong('Комментарий к дню', PLAN_DAY_TEXT_LIMITS.dayComment),
    dayFormat: dayFormat('День'),
    dayMissing: noSuchDay('День'),

    /** Календарь месяца (days/calendar). */
    monthFormat: `Месяц — в виде ГГГГ-ММ, ${PLAN_YEARS_RANGE}`,

    /** Период плана (period). */
    periodFromFormat: dayFormat('Начало периода'),
    periodFromMissing: noSuchDay('Начало периода'),
    periodToFormat: dayFormat('Конец периода'),
    periodToMissing: noSuchDay('Конец периода'),

    /** Старое окно планов (targets/save): значение integer-поля. */
    targetValueMin: 'План не может быть отрицательным',
    targetValueMax: 'План не больше ' + formatPlanNumber(PLAN_INT_MAX),
} as const;
