/**
 * Закрытость периода отчёта и TTL кэша результата (чистые функции).
 *
 * Период закрыт, когда его последний день раньше первого дня ТЕКУЩЕГО
 * месяца: тогда он целиком лежит в прошлых месяцах, и результат можно
 * хранить долго (KPI_CLOSED_PERIOD_TTL_SECONDS). Открытый период (хоть
 * день в текущем месяце или в будущем) живёт только транспортным буфером
 * (KPI_RESULT_TTL_SECONDS).
 *
 * «Текущий месяц» определяется по часам СЕРВЕРА (локальные компоненты
 * Date, как и в month-segments.util). Правки задним числом в закрытом
 * месяце видны только после «Пересчитать» (forceRefresh: true).
 */
import { IsoDate, monthOf } from '../../shared/lib/month-segments.util';
import {
    KPI_CLOSED_PERIOD_TTL_SECONDS,
    KPI_RESULT_TTL_SECONDS,
} from '../constants/report-queue.const';

/**
 * Период закрыт: последний день (включительно, yyyy-MM-dd) строго раньше
 * первого дня текущего месяца. ISO-даты сравниваются строками.
 */
export const isClosedReportPeriod = (
    toIsoInclusive: IsoDate,
    now: Date,
): boolean => toIsoInclusive < `${monthOf(now)}-01`;

/** Длина «YYYY-MM» в дате YYYY-MM-DD. */
const MONTH_PREFIX_LENGTH = 7;

/** Откуда числа результата: режим хранилища портала и источник. */
export interface ReportResultSource {
    /** Портал в режиме хранилища показателей по дням `on` (хвост ключа). */
    dayStore: boolean;
    /**
     * Числа взяты из хранилища. События из него, а «К исполнению» из Битрикса
     * (нет истории до периода) — false: перечитывать портал при каждом
     * открытии закрытого месяца незачем, срок — как у отчёта из Битрикса.
     */
    fromStore: boolean;
}

/**
 * TTL результата по источнику: из хранилища — всегда буфер (хранилище и
 * есть долгий источник, отчёт из него считается быстро), иначе — как
 * `reportResultTtlSeconds`.
 */
export const reportResultTtlFor = (
    toIsoInclusive: IsoDate,
    now: Date,
    source: ReportResultSource,
): number =>
    source.fromStore
        ? KPI_RESULT_TTL_SECONDS
        : reportResultTtlSeconds(toIsoInclusive, now);

/**
 * «Просрочено (задачи)» периода замораживается, только когда период
 * целиком лежит в прошлых месяцах: последний день раньше 1-го числа
 * текущего месяца по поясу портала (`today` — YYYY-MM-DD портала). Это то
 * же правило «закрытых месяцев до «Пересчитать»», что у конверта отчёта.
 * Период текущего месяца (хоть кончился вчера) не замораживается: сроки
 * задач переносят постоянно, и свежий перенос должен быть виден сразу.
 */
export const isClosedTasksOverduePeriod = (
    toIsoInclusive: IsoDate,
    today: string,
): boolean => toIsoInclusive < `${today.slice(0, MONTH_PREFIX_LENGTH)}-01`;

/** TTL результата в секундах: долгий для закрытого периода, иначе буфер. */
export const reportResultTtlSeconds = (
    toIsoInclusive: IsoDate,
    now: Date,
): number =>
    isClosedReportPeriod(toIsoInclusive, now)
        ? KPI_CLOSED_PERIOD_TTL_SECONDS
        : KPI_RESULT_TTL_SECONDS;
