/**
 * Помощники сервиса прохода (чистые функции): текст сбоя, «тихий» ли сбой,
 * исход прохода и читатель под вид прохода.
 */
import {
    isKpiTaskStoreSchemaMissing,
    KPI_TASK_STORE_JOB_KIND,
    type KpiTaskStoreJobKind,
} from '@lib/kpi-task-store';
import type { ETimeZone } from '@lib/shared/lib/date';
import {
    bitrixOperatingGuard,
    classifyBitrixFailure,
    DAY_STORE_BITRIX_FAILURE,
} from '../../day-store/lib/day-store-bitrix-limit.util';
import {
    KPI_TASK_STORE_RELOAD_PAGE_PAUSE_MS,
    KPI_TASK_STORE_TASKS_METHOD,
} from '../constants/task-store.const';
import {
    KpiTaskStoreReader,
    type KpiTaskStoreBitrix,
} from '../use-cases/task-store.reader';
import type {
    KpiTaskStorePassOutcome,
    KpiTaskStorePassResult,
} from './task-store-pass.types';

/** Текст сбоя для журнала и строки состояния; «нет таблиц» — словами. */
export const passFailureMessage = (failure: unknown): string =>
    isKpiTaskStoreSchemaMissing(failure)
        ? 'таблиц хранилища задач в базе нет — миграции не применены'
        : failure instanceof Error
          ? failure.message
          : String(failure);

/**
 * Сбой без тревоги: таблиц нет, лимит времени метода Битрикса, любая
 * дочитка (следующий тик или ночь повторят). Ночные перечитки — с тревогой.
 */
export const isQuietPassFailure = (
    failure: unknown,
    kind: KpiTaskStoreJobKind,
): boolean =>
    isKpiTaskStoreSchemaMissing(failure) ||
    classifyBitrixFailure(failure) === DAY_STORE_BITRIX_FAILURE.retryLater ||
    kind === KPI_TASK_STORE_JOB_KIND.delta;

export const passResult = (
    domain: string,
    kind: KpiTaskStoreJobKind,
    outcome: KpiTaskStorePassOutcome,
    reason: string | null,
    deltaAt: Date | null,
): KpiTaskStorePassResult => ({ domain, kind, outcome, reason, deltaAt });

/** Как читать ночные перечитки: ждать ли сброса окна лимита и пауза страниц. */
export interface KpiTaskStoreReloadReading {
    waitForLimit: boolean;
    pagePauseMs?: number;
}

/**
 * Причина сбоя прохода, у которого в ответе Битрикса есть строки без
 * номера или статуса задачи: такую строку не записать, а пропустить молча
 * нельзя — полная и ночная перечитки удалили бы её как пропавшую, дочитка
 * потеряла бы правку.
 */
export const unparsedRowsFailure = (
    skipped: number,
    consequence: string,
): string =>
    `у ${skipped} строк ответа Битрикса не разобран номер или статус задачи — ${consequence}`;

/**
 * Читатель под вид прохода: ночные перечитки — с защитой по лимиту
 * времени метода (`bitrixOperatingGuard`, фон ждёт сброса окна) и паузой
 * между страницами; дочитка — без паузы, но с той же защитой без ожидания:
 * метод выбрал окно — «повторить позже» (дочитка не держит полосу и замок
 * минутами, человек не ждёт сброса окна).
 */
export function createPassReader(
    bitrix: KpiTaskStoreBitrix,
    timezone: ETimeZone,
    kind: KpiTaskStoreJobKind,
    reading: KpiTaskStoreReloadReading,
): KpiTaskStoreReader {
    if (kind === KPI_TASK_STORE_JOB_KIND.delta) {
        return new KpiTaskStoreReader(bitrix, timezone, {
            onResponse: bitrixOperatingGuard(
                KPI_TASK_STORE_TASKS_METHOD,
                false,
            ),
        });
    }
    return new KpiTaskStoreReader(bitrix, timezone, {
        onResponse: bitrixOperatingGuard(
            KPI_TASK_STORE_TASKS_METHOD,
            reading.waitForLimit,
        ),
        pagePauseMs: reading.pagePauseMs ?? KPI_TASK_STORE_RELOAD_PAGE_PAUSE_MS,
    });
}
