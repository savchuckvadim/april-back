/**
 * Константы записи KPI в Google-таблицу на стороне kpi-report-sales:
 * расписание, замок портала, колонки, которых нет в отчёте (эфир,
 * «Просрочено на конец дня»), состав «Сводного» (двойник фронта) и исходы
 * дочитки, после которых сегодняшнему дню можно верить.
 */
import type { AiLocalSlot } from '@lib/sales-ai-analytics';
import type { FilterInnerCode } from '../../shared/dto/kpi.dto';

/**
 * Ночная запись: позже ночной перечитки хранилища (02:30) с запасом на
 * неё — 04:30 по местному времени портала. Тот же ежечасный тик (минута
 * :30) в рабочее время пишет сегодняшние строки (`report_sheet_today_hourly`).
 */
export const KPI_SHEET_NIGHTLY_SLOT: AiLocalSlot = { hour: 4, minute: 30 };
export const KPI_SHEET_HOURLY_CRON_NAME = 'kpi-google-sheet-hourly';

/** Снимок «Просрочено на конец дня» — в 23:50 по местному времени портала. */
export const KPI_SHEET_OVERDUE_SLOT: AiLocalSlot = { hour: 23, minute: 50 };
export const KPI_SHEET_OVERDUE_CRON_NAME = 'kpi-google-sheet-overdue';

/**
 * Догоняющий снимок за вчера (если в 23:50 не сняли) — тем же тиком на :50
 * в 00:50 и 01:50 местного времени, до 02:00 (ревью 21.12, schedule#0).
 */
export const KPI_SHEET_OVERDUE_CATCH_UP_SLOTS: readonly AiLocalSlot[] = [
    { hour: 0, minute: 50 },
    { hour: 1, minute: 50 },
];

/** Контекст сообщений о полноте батча счётчиков снимка. */
export const KPI_SHEET_OVERDUE_BATCH_CONTEXT =
    'Google-таблица: просрочено на конец дня' as const;

/**
 * Замки записи (свои, не замок хранилища: запись строк хранилища не
 * трогает): по порталу и по цели — таблица + лист (два портала с одним
 * листом не пишут его одновременно). TTL с запасом на запись 62 дней;
 * занято — ждём до 15 с, дальше джоба откладывается (`KpiSheetDeferral`),
 * а не держит очередь.
 */
export const KPI_SHEET_LOCK_PREFIX = 'kpi-google-sheet:write-lock' as const;
export const KPI_SHEET_LOCK_TTL_MS = 15 * 60 * 1000;
export const KPI_SHEET_LOCK_WAIT_MS = 15 * 1000;
export const KPI_SHEET_LOCK_POLL_MS = 5 * 1000;

/** Ключ замка портала. */
export const kpiSheetPortalLockKey = (domain: string): string =>
    `${KPI_SHEET_LOCK_PREFIX}:${domain}`;

/** Ключ замка цели записи: таблица и лист. */
export const kpiSheetTargetLockKey = (
    spreadsheetId: string,
    tabName: string,
): string => `${KPI_SHEET_LOCK_PREFIX}:target:${spreadsheetId}:${tabName}`;

/** Колонки листа, которых нет в отчёте событий: код и подпись. */
export const KPI_SHEET_EXTRA_COLUMN = {
    /** Эфир за день: секунды всех звонков / 60, один знак. */
    airtime: { code: 'air:minutes', title: 'Эфир, мин' },
    /** Открытые просроченные задачи на конец дня (снимок 23:50). */
    overdueEod: {
        code: 'eod:tasks_open_overdue',
        title: 'Просрочено на конец дня',
    },
} as const;

/** Начало подписи колонки плана по умолчанию (как у фронта): «План: Звонки». */
export const KPI_SHEET_PLAN_LABEL_PREFIX = 'План: ';

/**
 * Показатели событий, которых нет во вкладке «Сводный» отчёта — двойник
 * `MERGED_EXCLUDED_KPI_CODES` фронта (front-next/apps/kpi-sales,
 * shared/lib/merged-actions.util.ts, решение 11.12.2026): сводные
 * «План»/«Результативные» и звонковые действия (звонки там — из
 * статистики звонков). «К исполнению», звонки по решению и подколонки
 * `__tag__`/`__ct__` входят. Правка — в обоих местах.
 */
export const KPI_SHEET_MERGED_EXCLUDED_CODES = [
    'result_communication_plan',
    'result_communication_done',
    'call_plan',
    'call_done',
    'call_expired',
    'call_pound',
    'call_act_noresult_fail',
] as const satisfies readonly FilterInnerCode[];

/** Подпись сотрудника без имени в Битриксе. */
export const kpiSheetUnnamedUser = (userId: number): string =>
    `Сотрудник ${userId}`;
