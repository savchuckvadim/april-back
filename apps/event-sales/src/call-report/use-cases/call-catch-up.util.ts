import {
    catchUpWindowOf,
    type CallCatchUpJobData,
    type CallCatchUpResult,
} from '@lib/call-lib/call-report/call-catch-up';
import type { EffectiveCallReportSettings } from '../services/call-report-settings.service';
import type {
    CallReportScanOptions,
    CallReportScanResult,
} from '../scan/call-scan.types';

/**
 * Потолок строк телефонии за догон — как у ручного скана (maxRows ≤ 20 000):
 * месяц портала с десятками сотрудников не должен упираться в обычные 2000.
 */
export const CATCH_UP_MAX_ROWS = 20_000;

/** Сообщение, когда портал не разбирает звонки: догон ему не нужен. */
export const CATCH_UP_PORTAL_DISABLED_MESSAGE =
    'Разбор звонков на портале выключен: включите «Обрабатывать звонки портала» в настройках AI портала и повторите догон.';

/**
 * Параметры скана для догона: окно по датам и настройки ПОРТАЛА (минимальная
 * длительность, список сотрудников, только отдел продаж) — как у обхода по
 * расписанию. Подсчёт — без постановки и без лимита, со сверкой с
 * телефонией; запуск — не больше `maxCalls`. Карточки «AI-анализ звонков» и
 * записи в таймлайне при догоне по умолчанию НЕ создаются (решение владельца
 * 30.11.2026: разбор пишется в базу и виден в интерфейсе звонка, без ссылки
 * на карточку); запрос может их включить, но настройка портала «создавать
 * карточки» главнее. Алерты РОПу по прошлым звонкам не шлются.
 */
export function catchUpScanOptions(
    data: CallCatchUpJobData,
    portal: EffectiveCallReportSettings,
): CallReportScanOptions {
    const { sinceIso, untilIso } = catchUpWindowOf(data);
    const options: CallReportScanOptions = {
        minDurationSec: portal.minDurationSec,
        sinceIso,
        untilIso,
        allowedUserIds: portal.allowedUserIds ?? undefined,
        salesOnly: portal.salesOnly,
        maxRows: CATCH_UP_MAX_ROWS,
    };
    if (data.mode === 'count') return { ...options, dryRun: true };
    const withCards =
        (data.createSmartItem ?? false) && portal.createSmartEnabled;
    return {
        ...options,
        maxPerRun: data.maxCalls,
        createSmartItem: withCards,
        skipCard: !withCards,
        skipAlerts: true,
    };
}

/** Итог скана → итог догона (то, что читает админка). */
export function catchUpResultOf(
    data: CallCatchUpJobData,
    scan: CallReportScanResult,
): CallCatchUpResult {
    return {
        mode: data.mode,
        dateFrom: data.dateFrom,
        dateTo: data.dateTo,
        found: scan.found,
        alreadyProcessed: scan.alreadyProcessed,
        willTake: scan.willTake,
        takenByClientCard: scan.takenByClientCard,
        resolvedDeal: scan.resolvedDeal,
        skippedNonDeal: scan.skippedNonDeal,
        skippedNoAudio: scan.skippedNoAudio,
        skippedTooFresh: scan.skippedTooFresh,
        skippedNotSales: scan.skippedNotSales + (scan.skippedNotDemo ?? 0),
        enqueued: scan.enqueued,
        willTakeByDuration: scan.willTakeByDuration,
        truncated: scan.truncated === true,
        reconciliation: scan.reconciliation ?? null,
    };
}
