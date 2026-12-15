/**
 * Пагинированная выгрузка voximplant.statistic.get — общая для sync-режима
 * (AirtimeStatisticUseCase) и воркеров партиций.
 *
 * Громкая ошибка дропа: rate-limiter Битрикса под перегрузом дропает вызовы
 * ТИХО (fail-open), и страница приходит без поля result — раньше это давало
 * молча неполный отчёт (инцидент 2026-07-27). Теперь такая страница —
 * исключение: job падает и ретраится, sync-запрос отвечает 500 вместо
 * недостоверных цифр.
 */
import { Logger } from '@nestjs/common';
import { BitrixBaseApi } from '@lib/bitrix';
import {
    VoximplantAirtimeFilter,
    VoximplantAirtimeRow,
    VoximplantRowsFilter,
    VoximplantStatisticEnvelope,
} from '../types/airtime-statistic.type';

export const VOXIMPLANT_STATISTIC_METHOD = 'voximplant.statistic.get';

/** Страница статистики потеряна (дроп лимитера/обрыв) — отчёт был бы неполным. */
export class AirtimePageDroppedError extends Error {
    constructor(pageStart: number) {
        super(
            `${VOXIMPLANT_STATISTIC_METHOD}: страница (start=${pageStart}) ` +
                'потеряна — ответ Битрикс без поля result (дроп rate-limiter ' +
                'или обрыв). Отчёт был бы неполным, расчёт остановлен.',
        );
        this.name = 'AirtimePageDroppedError';
    }
}

/**
 * Закрытое окно: уникальных строк собрано не столько, сколько Битрикс
 * насчитал по фильтру на первой странице, — выгрузка недостоверна.
 */
export class VoximplantTotalMismatchError extends Error {
    constructor(
        readonly collected: number,
        readonly total: number,
    ) {
        super(
            `${VOXIMPLANT_STATISTIC_METHOD}: собрано ${collected} строк, а Битрикс ` +
                `насчитал ${total} — выгрузка недостоверна, расчёт остановлен.`,
        );
        this.name = 'VoximplantTotalMismatchError';
    }
}

/** total первой страницы больше допустимого — выгрузка не начата. */
export class VoximplantTotalOverLimitError extends Error {
    constructor(
        readonly total: number,
        readonly limit: number,
    ) {
        super(
            `${VOXIMPLANT_STATISTIC_METHOD}: под фильтр подходит ${total} строк — ` +
                `больше предела ${limit}; выгрузка не начата`,
        );
        this.name = 'VoximplantTotalOverLimitError';
    }
}

export interface AirtimeFetchResult {
    rows: VoximplantAirtimeRow[];
    truncated: boolean;
    /** Сколько строк насчитал Битрикс на первой странице; не отдал — null. */
    total: number | null;
    /** Сколько повторов по ID отброшено. */
    duplicates: number;
}

/** Как читать: фоновая загрузка хранилища задаёт строгие проверки и паузы. */
export interface VoximplantFetchOptions {
    /** Портал — для предупреждений в журнале. */
    portal?: string;
    /** total первой страницы больше — сразу ошибка, без выкачки. */
    maxTotal?: number;
    /**
     * Окно закрыто (прошлый день хранилища): уникальных строк должно быть
     * ровно `total` первой страницы, иначе ошибка. Без него недобор —
     * предупреждение и итог по прочитанному, как раньше.
     */
    exactTotal?: boolean;
    /** Пауза между страницами (фоновые загрузки), мс. */
    pageDelayMs?: number;
    /** Проверка каждой страницы (лимит времени метода и т. п.); бросает — стоп. */
    onPage?: (envelope: VoximplantStatisticEnvelope) => Promise<void> | void;
}

const sleep = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms));

/** Ключ строки для повторов: ID (есть всегда у Битрикса), иначе CALL_ID. */
const rowKey = (row: VoximplantAirtimeRow): string =>
    row.ID !== undefined && row.ID !== null
        ? `id:${String(row.ID)}`
        : `call:${row.CALL_ID}`;

/** Где читали — для журнала: портал и окно выборки. */
const whereOf = (filter: VoximplantRowsFilter, portal?: string): string =>
    `${portal ? `[${portal}] ` : ''}${VOXIMPLANT_STATISTIC_METHOD} ` +
    `${filter['>CALL_START_DATE']}..${filter['<CALL_START_DATE'] ?? 'сейчас'}`;

/**
 * Сверка уникальных строк с total первой страницы: у закрытого окна
 * (`exactTotal`) любое расхождение — ошибка; иначе недобор —
 * предупреждение (перебор у идущего окна — новые звонки).
 */
function checkTotal(
    collected: number,
    total: number,
    options: VoximplantFetchOptions,
    warn: (message: string) => void,
): void {
    if (options.exactTotal) {
        if (collected !== total) {
            throw new VoximplantTotalMismatchError(collected, total);
        }
        return;
    }
    if (collected >= total) return;
    warn(
        `собрано ${collected} строк, а Битрикс насчитал ${total} — ` +
            'итог по прочитанному (как раньше)',
    );
}

/** total первой страницы (не отдал — null) против предела `maxTotal`. */
function firstTotal(
    response: VoximplantStatisticEnvelope,
    options: VoximplantFetchOptions,
): number | null {
    const reported = Number(response.total);
    if (!Number.isFinite(reported)) return null;
    if (options.maxTotal !== undefined && reported > options.maxTotal) {
        throw new VoximplantTotalOverLimitError(reported, options.maxTotal);
    }
    return reported;
}

/**
 * Фильтр выборки. userIds не передан — выборка по ВСЕМУ порталу
 * (воркер партиции: результат не зависит от состава отдела).
 * Границы строгие (`>`/`<`) — семантика прежней единой выборки.
 */
export const buildAirtimeFilter = (
    userIds: readonly number[] | undefined,
    fromExclusive: string,
    toExclusive: string,
): VoximplantAirtimeFilter => ({
    ...(userIds ? { PORTAL_USER_ID: userIds.map(String) } : {}),
    '>CALL_START_DATE': fromExclusive,
    '<CALL_START_DATE': toExclusive,
    '>CALL_DURATION': 0,
});

/**
 * Пагинированная выгрузка строк статистики (Битрикс отдаёт по 50 строк):
 * `SORT CALL_START_DATE ASC`, страницы по `start` — как раньше (сортировка
 * по ID без близкой нижней границы заставляет Битрикс сканировать таблицу
 * с начала: секунды на каждое чтение). Повторы по ID на стыке страниц
 * отбрасываются, уникальные строки сверяются с `total` первой страницы
 * (см. `checkTotal`). Фильтр — эфира (с порогом длительности) или окно
 * хранилища (все звонки).
 */
export async function fetchAirtimeRows(
    bitrixApi: BitrixBaseApi,
    filter: VoximplantRowsFilter,
    maxRows: number,
    logger: Logger,
    options: VoximplantFetchOptions = {},
): Promise<AirtimeFetchResult> {
    const rows: VoximplantAirtimeRow[] = [];
    const seen = new Set<string>();
    let duplicates = 0;
    let total: number | null = null;
    let start = 0;
    let complete = false;

    while (!complete && rows.length < maxRows) {
        const response = (await bitrixApi.call(VOXIMPLANT_STATISTIC_METHOD, {
            FILTER: filter,
            SORT: 'CALL_START_DATE',
            ORDER: 'ASC',
            start,
        })) as VoximplantStatisticEnvelope | null | undefined;

        // Легитимный пустой ответ — это { result: [] }; конверт без result —
        // потерянная страница (дроп лимитера), тихо продолжать нельзя.
        if (
            !response ||
            typeof response !== 'object' ||
            !('result' in response)
        ) {
            throw new AirtimePageDroppedError(start);
        }
        await options.onPage?.(response);
        if (total === null) total = firstTotal(response, options);

        const page = response.result ?? [];
        for (const row of page) {
            const key = rowKey(row);
            if (seen.has(key)) {
                duplicates += 1;
                continue;
            }
            seen.add(key);
            rows.push(row);
        }
        if (!page.length || response.next === undefined) {
            complete = true;
        } else {
            start = response.next;
            if (options.pageDelayMs) await sleep(options.pageDelayMs);
        }
    }

    if (complete && total !== null) {
        checkTotal(rows.length, total, options, message =>
            logger.warn(`${whereOf(filter, options.portal)}: ${message}`),
        );
    }

    // Диагностика направлений: гистограмма CALL_TYPE в ответе Bitrix.
    // Если входящие (CALL_TYPE 2/3) в отчёте всегда нули — по логу видно,
    // приходят ли они вообще из voximplant.statistic.get.
    logger.log(
        `${VOXIMPLANT_STATISTIC_METHOD}: собрано ${rows.length} строк` +
            (complete ? '' : ` — обрезано по лимиту ${maxRows}`) +
            (duplicates ? `, повторов отброшено ${duplicates}` : '') +
            ` · CALL_TYPE=${JSON.stringify(callTypeHistogram(rows))}`,
    );
    return { rows, truncated: !complete, total, duplicates };
}

/** Гистограмма значений CALL_TYPE (для диагностики входящих/исходящих). */
export function callTypeHistogram(
    rows: readonly VoximplantAirtimeRow[],
): Record<string, number> {
    const histogram: Record<string, number> = {};
    for (const row of rows) {
        const key =
            row.CALL_TYPE === undefined ? 'undefined' : String(row.CALL_TYPE);
        histogram[key] = (histogram[key] ?? 0) + 1;
    }
    return histogram;
}
