import { Logger } from '@nestjs/common';
import type { BitrixBaseApi } from '@lib/bitrix';
import {
    fetchAirtimeRows,
    VOXIMPLANT_STATISTIC_METHOD,
} from '../../../airtime/lib/voximplant-fetch.util';
import type { VoximplantWindowFilter } from '../../../airtime/types/airtime-statistic.type';
import {
    DAY_STORE_BITRIX_PAGE_PAUSE_MS,
    DAY_STORE_CALLS_MAX_ROWS,
} from '../../constants/day-store.const';
import { bitrixOperatingGuard } from '../../lib/day-store-bitrix-limit.util';
import { rollupCallRows, type CallRollup } from '../lib/call-hour-rollup.util';
import { callDayFilter, callFromHourFilter } from '../lib/call-window.util';

/** Выгрузка обрезана по пределу строк — писать неполные часы нельзя. */
export class DayStoreCallsTruncatedError extends Error {
    constructor(what: string, rows: number) {
        super(
            `телефония ${what}: выгрузка обрезана на ${rows} строках — ничего не записано`,
        );
        this.name = 'DayStoreCallsTruncatedError';
    }
}

/** Как читать: ждать ли сброса окна лимита Битрикса (фоновая загрузка). */
export interface DayStoreCallsReaderOptions {
    waitForLimit: boolean;
}

/**
 * Чтение телефонии для хранилища: все звонки портала (без фильтра по
 * сотрудникам и длительности) за окно и свёртка по местным часам.
 * Постранично по ID с паузой, повторы по ID отброшены, total первой
 * страницы — против предела и собранного (у закрытого дня — точно),
 * `time.operating` — под контролем. Пагинация и громкая ошибка
 * потерянной страницы — общие с эфиром (`fetchAirtimeRows`).
 * НЕ Injectable: инстанс api портала — параметр.
 */
export class DayStoreCallsReader {
    private readonly logger = new Logger(DayStoreCallsReader.name);

    constructor(
        private readonly api: BitrixBaseApi,
        private readonly domain: string,
        private readonly options: DayStoreCallsReaderOptions = {
            waitForLimit: false,
        },
    ) {}

    /** Местный день целиком; закрытый (прошлый) день — сверка с total точная. */
    readDay(day: string, closed: boolean): Promise<CallRollup> {
        return this.read(
            callDayFilter(this.domain, day),
            `день ${day}`,
            closed,
        );
    }

    /** С начала местного часа и до сейчас (дочитка). */
    readFromHour(day: string, hour: number): Promise<CallRollup> {
        return this.read(
            callFromHourFilter(this.domain, day, hour),
            `с ${day} ${hour}:00`,
            false,
        );
    }

    private async read(
        filter: VoximplantWindowFilter,
        what: string,
        exactTotal: boolean,
    ): Promise<CallRollup> {
        const { rows, truncated } = await fetchAirtimeRows(
            this.api,
            filter,
            DAY_STORE_CALLS_MAX_ROWS,
            this.logger,
            {
                portal: this.domain,
                // Хранилище: недобор и ответ без растущего ID — ошибки.
                strict: true,
                maxTotal: DAY_STORE_CALLS_MAX_ROWS,
                exactTotal,
                pageDelayMs: DAY_STORE_BITRIX_PAGE_PAUSE_MS,
                onPage: bitrixOperatingGuard(
                    VOXIMPLANT_STATISTIC_METHOD,
                    this.options.waitForLimit,
                ),
            },
        );
        if (truncated) throw new DayStoreCallsTruncatedError(what, rows.length);
        return rollupCallRows(rows, this.domain);
    }
}
