import { Logger } from '@nestjs/common';
import type { BitrixBaseApi } from '@lib/bitrix';
import { fetchAirtimeRows } from '../../../airtime/lib/voximplant-fetch.util';
import type { VoximplantWindowFilter } from '../../../airtime/types/airtime-statistic.type';
import { DAY_STORE_CALLS_MAX_ROWS } from '../../constants/day-store.const';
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

/**
 * Чтение телефонии для хранилища: все звонки портала (без фильтра по
 * сотрудникам и длительности) за окно и свёртка по местным часам.
 * Пагинация и громкая ошибка потерянной страницы — общие с эфиром
 * (`fetchAirtimeRows`). НЕ Injectable: инстанс api портала — параметр.
 */
export class DayStoreCallsReader {
    private readonly logger = new Logger(DayStoreCallsReader.name);

    constructor(
        private readonly api: BitrixBaseApi,
        private readonly domain: string,
    ) {}

    /** Местный день целиком. */
    readDay(day: string): Promise<CallRollup> {
        return this.read(callDayFilter(this.domain, day), `день ${day}`);
    }

    /** С начала местного часа и до сейчас (дочитка). */
    readFromHour(day: string, hour: number): Promise<CallRollup> {
        return this.read(
            callFromHourFilter(this.domain, day, hour),
            `с ${day} ${hour}:00`,
        );
    }

    private async read(
        filter: VoximplantWindowFilter,
        what: string,
    ): Promise<CallRollup> {
        const { rows, truncated } = await fetchAirtimeRows(
            this.api,
            filter,
            DAY_STORE_CALLS_MAX_ROWS,
            this.logger,
        );
        if (truncated) throw new DayStoreCallsTruncatedError(what, rows.length);
        return rollupCallRows(rows, this.domain);
    }
}
