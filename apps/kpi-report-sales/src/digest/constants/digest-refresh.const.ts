/**
 * Фоновое обновление готовой копии сегодняшнего дайджеста (решение
 * владельца 22.12.2026). Правило ai/rules/heavy-endpoint-queue.md про
 * «только минуты» для дайджеста за сегодня здесь осознанно смягчено:
 * части сегодняшнего дня живут до конца местного дня портала, а свежесть
 * держит этот фон и подпись «Данные на ЧЧ:ММ» на экране.
 */

/** Тик раз в минуту; кто из порталов и когда обновляется — решает сервис. */
export const KPI_DIGEST_REFRESH_CRON = '* * * * *' as const;
export const KPI_DIGEST_REFRESH_CRON_NAME = 'kpi-digest-refresh' as const;

/** Обновление начинается за час до начала рабочего дня портала. */
export const KPI_DIGEST_REFRESH_LEAD_MS = 60 * 60 * 1000;

/**
 * Запас на «дрейф» минутного тика: попытка начата в 10:00:05, а тик
 * 10:15:00 пришёл раньше интервала — не ждём лишнюю минуту.
 */
export const KPI_DIGEST_REFRESH_TICK_SLACK_MS = 30 * 1000;

/**
 * Часть, собранная не больше этого времени назад (человеком или прошлой
 * попыткой), на очередном обновлении не пересобирается: соседний расчёт
 * только что принёс свежее, второй раз то же читать незачем.
 */
export const KPI_DIGEST_REFRESH_REUSE_MS = 3 * 60 * 1000;

/**
 * Запас на длительность сборки для порталов без живого фона: метки частей
 * (builtAt/computedAt) ставятся в начале сборки, а срок жизни записи в кэше
 * считается от её конца. Без запаса копия отвергалась бы раньше обычного TTL.
 */
export const KPI_DIGEST_BUILD_MARGIN_MS = 3 * 60 * 1000;

/** Состояние попытки обновления портала (кластерное, AppCache). */
export const KPI_DIGEST_REFRESH_STATE_KEY = 'refresh:last' as const;
export const KPI_DIGEST_REFRESH_STATE_TTL_SECONDS = 24 * 60 * 60;

/** Снимок «просрочено» по ростеру: не старше 2 часов при любом интервале. */
export const KPI_DIGEST_OVERDUE_ROSTER_MAX_TTL_SECONDS = 2 * 60 * 60;

/** Сколько интервалов обновления переживает снимок, если одно не удалось. */
export const KPI_DIGEST_OVERDUE_ROSTER_INTERVALS = 2;

/** Источник вызовов Битрикса и календаря из фонового обновления. */
export const KPI_DIGEST_REFRESH_CALL_SOURCE =
    'cron:kpi-digest-refresh' as const;
export const KPI_DIGEST_REFRESH_CALENDAR_CALL_SOURCE =
    'kpi-digest:refresh-schedule' as const;
export const KPI_DIGEST_REFRESH_CALL_OPERATION =
    'Дайджест KPI продаж: обновление готовой копии';

/**
 * Фон считается живым, если удачное обновление портала было не позже
 * стольких интервалов назад. Только тогда открытие человеком оставляет
 * сегодняшние части жить до конца дня; иначе (вне рабочего окна, сбои,
 * выключили в течение дня) части свежеют по-старому — коротким буфером.
 */
export const KPI_DIGEST_REFRESH_HEALTHY_INTERVALS = 3;

/**
 * Предельный возраст сегодняшней копии при открытии человеком, пока фон жив:
 * `max(KPI_DIGEST_COPY_MAX_AGE_INTERVALS × интервал, KPI_DIGEST_COPY_MIN_MAX_AGE_MS)`.
 * Часть или партиция задач старше (фон не успел, часть мягко не собралась,
 * сотрудник вне ростера отделов продаж) пересобирается запросом человека,
 * моложе — берётся как есть.
 */
export const KPI_DIGEST_COPY_MAX_AGE_INTERVALS = 2;
export const KPI_DIGEST_COPY_MIN_MAX_AGE_MS = 10 * 60 * 1000;

/**
 * Отметка «началась «Пересчитать» по дню» (кластерная, AppCache): фон не
 * пишет части, если после начала его прохода по порталу и дню начался
 * принудительный пересчёт — иначе сборка фона, начатая раньше, затёрла бы
 * более свежие части пересчёта.
 */
export const KPI_DIGEST_RECOUNT_STAMP_KEY_PREFIX = 'recount:' as const;
export const KPI_DIGEST_RECOUNT_STAMP_TTL_SECONDS = 24 * 60 * 60;
