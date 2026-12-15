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
    constructor(afterId: number) {
        super(
            `${VOXIMPLANT_STATISTIC_METHOD}: страница (после ID=${afterId}) ` +
                'потеряна — ответ Битрикс без поля result (дроп rate-limiter ' +
                'или обрыв). Отчёт был бы неполным, расчёт остановлен.',
        );
        this.name = 'AirtimePageDroppedError';
    }
}

/**
 * Собрано меньше строк, чем Битрикс насчитал по фильтру на первой странице
 * (или больше там, где окно закрыто) — выгрузка недостоверна.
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
    /**
     * Путь хранилища: недобор против total и ответ без растущего ID —
     * ошибки. Без него (старый путь эфира и дайджеста) — предупреждение и
     * итог по прочитанному, как раньше.
     */
    strict?: boolean;
    /** total первой страницы больше — сразу ошибка, без выкачки. */
    maxTotal?: number;
    /** Окно закрыто: собрано должно ровно совпасть с total (иначе — не меньше). */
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

/** Наибольший числовой ID страницы; нет — null. */
const maxIdOf = (page: readonly VoximplantAirtimeRow[]): number | null => {
    const ids = page
        .map(row => Number(row.ID))
        .filter(id => Number.isFinite(id));
    return ids.length ? Math.max(...ids) : null;
};

/** Где читали — для журнала: портал и окно выборки. */
const whereOf = (filter: VoximplantRowsFilter, portal?: string): string =>
    `${portal ? `[${portal}] ` : ''}${VOXIMPLANT_STATISTIC_METHOD} ` +
    `${filter['>CALL_START_DATE']}..${filter['<CALL_START_DATE'] ?? 'сейчас'}`;

/**
 * Сверка собранного с total первой страницы. Недобор — ошибка только при
 * `strict` (хранилище), иначе предупреждение; перебор — ошибка при
 * `exactTotal` (закрытое окно хранилища).
 */
function checkTotal(
    collected: number,
    total: number,
    options: VoximplantFetchOptions,
    warn: (message: string) => void,
): void {
    const lost = collected < total;
    const extra = options.exactTotal === true && collected > total;
    if (!lost && !extra) return;
    if (extra || options.strict) {
        throw new VoximplantTotalMismatchError(collected, total);
    }
    warn(
        `собрано ${collected} строк, а Битрикс насчитал ${total} — ` +
            'итог по прочитанному (как раньше)',
    );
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
 * Пагинированная выгрузка строк статистики (Битрикс отдаёт по 50 строк) —
 * по ключу: `SORT ID ASC` и `>ID` последней строки (новые звонки не
 * сдвигают страницы, как при `start`), повторы по ID отбрасываются,
 * собранное сверяется с `total` первой страницы (см. `checkTotal`). Нет
 * растущего ID: у хранилища — ошибка, у старого пути — чтение со сдвигом.
 * Фильтр — эфира (с порогом длительности) или окно хранилища (все звонки).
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
    let afterId = 0;
    // Запасное чтение старого пути: ID не растёт — дальше со сдвигом.
    let start = 0;
    let byOffset = false;
    let complete = false;
    const warn = (message: string): void =>
        logger.warn(`${whereOf(filter, options.portal)}: ${message}`);

    while (!complete && rows.length < maxRows) {
        const response = (await bitrixApi.call(VOXIMPLANT_STATISTIC_METHOD, {
            FILTER: { ...filter, '>ID': afterId },
            SORT: 'ID',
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
            throw new AirtimePageDroppedError(afterId);
        }
        await options.onPage?.(response);
        if (total === null) {
            const reported = Number(response.total);
            total = Number.isFinite(reported) ? reported : null;
            if (
                total !== null &&
                options.maxTotal !== undefined &&
                total > options.maxTotal
            ) {
                throw new VoximplantTotalOverLimitError(
                    total,
                    options.maxTotal,
                );
            }
        }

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
            break;
        }
        // Лимит строк исчерпан — дальше не читаем (truncated), как раньше.
        if (rows.length >= maxRows) break;
        const lastId = maxIdOf(page);
        if (byOffset) {
            start = response.next;
        } else if (lastId !== null && lastId > afterId) {
            afterId = lastId;
        } else if (options.strict) {
            // Без растущего ID следующая страница была бы той же самой.
            throw new AirtimePageDroppedError(afterId);
        } else {
            warn('в ответе нет растущего ID — дальше чтение со сдвигом');
            byOffset = true;
            start = response.next;
        }
        if (options.pageDelayMs) await sleep(options.pageDelayMs);
    }

    if (complete && total !== null) {
        checkTotal(rows.length, total, options, warn);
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
