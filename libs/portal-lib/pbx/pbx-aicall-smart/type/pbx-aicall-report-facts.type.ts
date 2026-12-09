import type { CallReportSmartEnumItem } from './pbx-aicall-smart.type';

/**
 * Справочники фактов разбора для отчётов руководителю и собственнику
 * (постановка ai/tasks/2026-11-06-owner-period-report.md, §3): исход
 * разговора, вид следующего шага, тема возражения, сбои не по вине
 * разговора, цены, допродажа, самопредставление.
 *
 * В поля смарта «AI-анализ звонков» эти факты НЕ пишутся (лимит строки
 * смарта, навык bitrix-field-limits) — живут в `user_result` разбора и в
 * лёгкой проекции `AnalyticsCallLiteRow.report`. Русские подписи ITEMS —
 * для текстов отчётов и витрины.
 */

/** Исход разговора: что в итоге произошло со сделкой по этому звонку. */
export const CALL_REPORT_OUTCOME_CODES = [
    'advanced',
    'callback_dated',
    'postponed',
    'refused',
    'no_contact',
    // Разговор по существу шёл и оборвался связью: не вина менеджера, но и
    // не «без контакта» — контакт был.
    'connection_lost',
] as const;
export type CallReportOutcomeCode = (typeof CALL_REPORT_OUTCOME_CODES)[number];
/** Исход «связь прервалась» — единственное место, где записан код. */
export const CALL_REPORT_OUTCOME_CONNECTION_LOST =
    'connection_lost' satisfies CallReportOutcomeCode;
/** Исходы «продвинут», «перезвон с датой», «отложено без даты». */
export const CALL_REPORT_OUTCOME_ADVANCED =
    'advanced' satisfies CallReportOutcomeCode;
export const CALL_REPORT_OUTCOME_CALLBACK_DATED =
    'callback_dated' satisfies CallReportOutcomeCode;
export const CALL_REPORT_OUTCOME_POSTPONED =
    'postponed' satisfies CallReportOutcomeCode;
/** Исход «без содержательного контакта»: до разговора по существу не дошло. */
export const CALL_REPORT_OUTCOME_NO_CONTACT =
    'no_contact' satisfies CallReportOutcomeCode;
/**
 * Исходы, при которых разговор дошёл до результата: договорённость (шаг
 * или перезвон с датой) либо отказ. У прерванного разговора (обрыв связи,
 * клиент закончил по своим обстоятельствам) с другим исходом результата
 * нет — закрытие и работа с отказом недостижимы (call-report-connection-lost.util).
 */
export const CALL_REPORT_RESULT_OUTCOME_CODES = [
    'advanced',
    'callback_dated',
    'refused',
] as const satisfies readonly CallReportOutcomeCode[];
export const CALL_REPORT_OUTCOME_ITEMS = [
    {
        CODE: 'advanced',
        VALUE: 'Продвинут: показ, доступ, КП или счёт',
        SORT: 100,
    },
    { CODE: 'callback_dated', VALUE: 'Перезвон с датой', SORT: 200 },
    { CODE: 'postponed', VALUE: 'Отложено без даты', SORT: 300 },
    { CODE: 'refused', VALUE: 'Отказ', SORT: 400 },
    { CODE: 'no_contact', VALUE: 'Без содержательного контакта', SORT: 500 },
    { CODE: 'connection_lost', VALUE: 'Связь прервалась', SORT: 600 },
] as const satisfies readonly (CallReportSmartEnumItem & {
    CODE: CallReportOutcomeCode;
})[];

/**
 * Кто закончил разговор раньше его естественного конца (focus-v3.9,
 * 09.12.2026, решение владельца): `client` — клиент сам сказал, что должен
 * закончить по внешней причине («мне надо бежать», «меня вызывают»,
 * «начинается совещание»). Это не обрыв связи (исход по общему правилу —
 * «перезвон с датой» или «отложено») и не ошибка менеджера: этапы, до
 * которых разговор не дошёл, недостижимы, как при обрыве. «Перезвоню»,
 * «давайте позже, я занят», «я подумаю», отказ — обычное завершение, не
 * признак. Признак внутренний: в поля смарта не пишется, живёт в
 * `user_result` разбора и lite-проекции; null — обычное завершение.
 */
export const CALL_REPORT_ENDED_BY_CODES = ['client'] as const;
export type CallReportEndedByCode = (typeof CALL_REPORT_ENDED_BY_CODES)[number];
/** Разговор закончил клиент по своим обстоятельствам — единственное место кода. */
export const CALL_REPORT_ENDED_BY_CLIENT =
    'client' satisfies CallReportEndedByCode;
export const isCallReportEndedByCode = (
    value: unknown,
): value is CallReportEndedByCode =>
    typeof value === 'string' &&
    (CALL_REPORT_ENDED_BY_CODES as readonly string[]).includes(value);

/** Вид следующего шага при nextStep.set = true. */
export const CALL_REPORT_NEXT_STEP_KINDS = [
    'presentation',
    'demo_access',
    'offer',
    'invoice',
    'callback',
    'other',
] as const;
export type CallReportNextStepKind =
    (typeof CALL_REPORT_NEXT_STEP_KINDS)[number];
/**
 * Виды шага, продвигающие сделку (показ, доступ, КП, счёт) — исход
 * `advanced`; созвон и «другое» — нет.
 */
export const CALL_REPORT_ADVANCING_NEXT_STEP_KINDS = [
    'presentation',
    'demo_access',
    'offer',
    'invoice',
] as const satisfies readonly CallReportNextStepKind[];
/** Вид шага «созвон» — единственное место, где записан код. */
export const CALL_REPORT_NEXT_STEP_KIND_CALLBACK =
    'callback' satisfies CallReportNextStepKind;
export const CALL_REPORT_NEXT_STEP_KIND_ITEMS = [
    { CODE: 'presentation', VALUE: 'Показ системы', SORT: 100 },
    { CODE: 'demo_access', VALUE: 'Тестовый доступ', SORT: 200 },
    { CODE: 'offer', VALUE: 'Коммерческое предложение', SORT: 300 },
    { CODE: 'invoice', VALUE: 'Счёт', SORT: 400 },
    { CODE: 'callback', VALUE: 'Созвон', SORT: 500 },
    { CODE: 'other', VALUE: 'Другое', SORT: 600 },
] as const satisfies readonly (CallReportSmartEnumItem & {
    CODE: CallReportNextStepKind;
})[];

/**
 * Тема возражения для отчёта — подробнее категории `CALL_REPORT_OBJECTION_CODES`
 * (та остаётся для смарта и истории рядов). Одно возражение несёт и
 * категорию, и тему.
 */
export const CALL_REPORT_OBJECTION_TOPICS = [
    'no_time',
    'not_decision_maker',
    'budget_procurement',
    'has_competitor',
    'send_to_email',
    'think_over',
    'not_interested',
    'tech_issue',
    'call_fatigue',
    'price',
    'other',
] as const;
export type CallReportObjectionTopic =
    (typeof CALL_REPORT_OBJECTION_TOPICS)[number];
/** Темы «нет времени», «уже есть другая система» и «другое» — единственное место кодов. */
export const CALL_REPORT_OBJECTION_TOPIC_NO_TIME =
    'no_time' satisfies CallReportObjectionTopic;
export const CALL_REPORT_OBJECTION_TOPIC_HAS_COMPETITOR =
    'has_competitor' satisfies CallReportObjectionTopic;
export const CALL_REPORT_OBJECTION_TOPIC_OTHER =
    'other' satisfies CallReportObjectionTopic;
export const CALL_REPORT_OBJECTION_TOPIC_ITEMS = [
    { CODE: 'no_time', VALUE: 'Нет времени, отчётный период', SORT: 100 },
    {
        CODE: 'not_decision_maker',
        VALUE: 'Не ЛПР, решает руководитель',
        SORT: 200,
    },
    { CODE: 'budget_procurement', VALUE: 'Нет бюджета, закупки', SORT: 300 },
    { CODE: 'has_competitor', VALUE: 'Уже есть другая система', SORT: 400 },
    { CODE: 'send_to_email', VALUE: '«Пришлите на почту»', SORT: 500 },
    { CODE: 'think_over', VALUE: 'Подумать, посоветоваться', SORT: 600 },
    { CODE: 'not_interested', VALUE: 'Не интересно', SORT: 700 },
    { CODE: 'tech_issue', VALUE: 'Технические проблемы', SORT: 800 },
    { CODE: 'call_fatigue', VALUE: 'Раздражение частыми звонками', SORT: 900 },
    { CODE: 'price', VALUE: 'Цена', SORT: 1000 },
    { CODE: 'other', VALUE: 'Другое', SORT: 1100 },
] as const satisfies readonly (CallReportSmartEnumItem & {
    CODE: CallReportObjectionTopic;
})[];

/** Сбой не по вине разговора: данные, связь, демо-доступ, обещания, бренд. */
export const CALL_REPORT_ISSUE_CODES = [
    'crm_duplicate',
    // focus-v3.2 (16.11.2026): общий «дубль» разделён на три причины.
    'crm_repeat_refused',
    'crm_existing_client',
    'wrong_contact',
    'telephony',
    // Связь оборвалась посреди разговора (запись кончается на полуслове).
    'connection_lost',
    'demo_access',
    'promise_broken',
    'brand_competition',
] as const;
export type CallReportIssueCode = (typeof CALL_REPORT_ISSUE_CODES)[number];
/** Сбой «связь прервалась» — единственное место, где записан код. */
export const CALL_REPORT_ISSUE_CONNECTION_LOST =
    'connection_lost' satisfies CallReportIssueCode;
export const CALL_REPORT_ISSUE_ITEMS = [
    {
        CODE: 'crm_duplicate',
        VALUE: 'Дубль в CRM: клиенту уже звонил другой менеджер',
        SORT: 100,
    },
    {
        CODE: 'crm_repeat_refused',
        VALUE: 'Повторный звонок отказавшему',
        SORT: 130,
    },
    {
        CODE: 'crm_existing_client',
        VALUE: 'Звонок действующему клиенту как новому',
        SORT: 160,
    },
    { CODE: 'wrong_contact', VALUE: 'Неверный контакт', SORT: 200 },
    { CODE: 'telephony', VALUE: 'Телефония и связь', SORT: 300 },
    {
        CODE: 'connection_lost',
        VALUE: 'Связь прервалась посреди разговора',
        SORT: 350,
    },
    { CODE: 'demo_access', VALUE: 'Демо-доступ не работает', SORT: 400 },
    { CODE: 'promise_broken', VALUE: 'Обещанное не сделано', SORT: 500 },
    {
        CODE: 'brand_competition',
        VALUE: 'Другой дистрибьютор того же бренда',
        SORT: 600,
    },
] as const satisfies readonly (CallReportSmartEnumItem & {
    CODE: CallReportIssueCode;
})[];

/** Цена, как прозвучала: обычная или по акции. */
export const CALL_REPORT_PRICE_KINDS = ['list', 'promo'] as const;
export type CallReportPriceKind = (typeof CALL_REPORT_PRICE_KINDS)[number];

/** Что именно менеджер предложил сверх запроса клиента. */
export const CALL_REPORT_UPSELL_KINDS = [
    'bundle',
    'period',
    'seats',
    'other',
] as const;
export type CallReportUpsellKind = (typeof CALL_REPORT_UPSELL_KINDS)[number];
export const CALL_REPORT_UPSELL_ITEMS = [
    { CODE: 'bundle', VALUE: 'Комплект: больше продуктов', SORT: 100 },
    { CODE: 'period', VALUE: 'Срок длиннее', SORT: 200 },
    { CODE: 'seats', VALUE: 'Больше доступов', SORT: 300 },
    { CODE: 'other', VALUE: 'Другое', SORT: 400 },
] as const satisfies readonly (CallReportSmartEnumItem & {
    CODE: CallReportUpsellKind;
})[];

/**
 * Ответ менеджера на вопрос собеседника «вы что-то предлагаете?»: вопроса
 * не было, ответил прямо, ушёл от ответа (репутационный риск у секретарей).
 */
export const CALL_REPORT_OFFER_QUESTION_CODES = [
    'none',
    'honest',
    'evasive',
] as const;
export type CallReportOfferQuestionCode =
    (typeof CALL_REPORT_OFFER_QUESTION_CODES)[number];
