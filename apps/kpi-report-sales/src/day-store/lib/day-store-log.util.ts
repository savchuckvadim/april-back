/**
 * Строки журнала загрузок хранилища: что ушло в базу по разнице и беды
 * записей — общие для полной загрузки дня и дочитки. Чистые функции.
 */
import type { KpiDayWriteResult } from '@lib/kpi-day-store';
import { DAY_STORE_LOG_TAG } from '../constants/day-store.const';
import type {
    DayStoreDayRead,
    DayStoreIssueCounts,
} from '../use-cases/day-store-day.reader';

/** Беды записей и повторы выгрузки — пояснениями через запятую. */
export function issueNotes(
    issues: DayStoreIssueCounts,
    duplicates = 0,
): string[] {
    const { noType, noAction, noDate, noId } = issues;
    return [
        duplicates ? `повторов в выгрузке ${duplicates}` : '',
        noType ? `без типа ${noType}` : '',
        noAction ? `без действия ${noAction}` : '',
        noDate ? `без даты ${noDate} (не записаны)` : '',
        noId ? `без id ${noId} (не записаны)` : '',
    ].filter(Boolean);
}

/** «вставлено N, обновлено M, удалено K, без изменений L». */
export function writtenText(
    written: Pick<
        KpiDayWriteResult,
        'inserted' | 'updated' | 'deleted' | 'unchanged'
    >,
): string {
    return (
        `вставлено ${written.inserted}, обновлено ${written.updated}, ` +
        `удалено ${written.deleted}, без изменений ${written.unchanged}`
    );
}

/** Пояснение дочитки: что записано, беды записей, дни с изменениями. */
export function topUpNotes(
    written: Pick<KpiDayWriteResult, 'inserted' | 'updated' | 'unchanged'>,
    issues: DayStoreIssueCounts,
    days: readonly string[],
): string {
    return [
        writtenText({ ...written, deleted: 0 }),
        ...issueNotes(issues),
        ...(days.length ? [`дни ${days.join(', ')}`] : []),
    ].join('; ');
}

/** Время шагов дочитки записей, мс. */
export interface DayStoreTopUpTimings {
    /** Портал, последний id, позиция окна — до первого запроса. */
    prepareMs: number;
    /** Запросы новых элементов «после id». */
    addedMs: number;
    /** Запросы правок окна «правки с». */
    modifiedMs: number;
    /** Запись порций, позиции окна и числа строк дней. */
    writeMs: number;
}

/** «время: подготовка N мс, после id N мс, правки с N мс, запись N мс». */
export function topUpTimingText(timings: DayStoreTopUpTimings): string {
    return (
        `время: подготовка ${timings.prepareMs} мс, после id ${timings.addedMs} мс, ` +
        `правки с ${timings.modifiedMs} мс, запись ${timings.writeMs} мс`
    );
}

/** Строка журнала полной загрузки дня. */
export function dayLoadLine(
    domain: string,
    day: string,
    read: DayStoreDayRead,
    written: KpiDayWriteResult,
    acceptedDrop: boolean,
): string {
    const notes = [
        ...(acceptedDrop
            ? ['падение выгрузки принято: то же через 12 часов после первого']
            : []),
        ...issueNotes(read.issues, written.duplicates),
    ];
    return (
        `${DAY_STORE_LOG_TAG} ${domain} ${day}: в Битриксе ${read.total}; ` +
        writtenText(written) +
        (notes.length ? `; ${notes.join(', ')}` : '')
    );
}
