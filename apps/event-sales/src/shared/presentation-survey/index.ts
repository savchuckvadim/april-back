/**
 * Анкета после презентации — ОБЩЕЕ место для всех её писателей. С
 * 02.12.2026 менеджер заполняет «Отчёт о презентации» из восьми пунктов
 * (`presentation-survey.report.ts`); прежний состав «5К/Хвост» принимается
 * от старых сборок и питает задание модели.
 *
 * Здесь живут коды полей (жёсткий whitelist), шаблоны, нормализация ответов
 * и сводки.
 * Пользуются оба входа:
 *  - основной поток event-report — ответы приезжают в payload отчёта
 *    (`presentation.survey`) и пишутся в лид/сделки/компанию тем же
 *    батчем, что и сам отчёт;
 *  - легаси-ручка `/event-sales/presentation-survey` — мост для старого
 *    React-фронта, который шлёт анкету отдельным запросом.
 *
 * Модуля Nest здесь нет намеренно: только константы и чистые функции.
 */
export * from './presentation-survey.codes';
export * from './presentation-survey.values';
export * from './presentation-survey.templates';
export * from './presentation-survey.report';
export * from './presentation-survey.summary';
export * from './presentation-survey.stored';
