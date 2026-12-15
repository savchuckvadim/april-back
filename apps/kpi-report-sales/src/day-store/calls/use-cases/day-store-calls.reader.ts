import { Logger } from '@nestjs/common';
import type { BitrixBaseApi } from '@lib/bitrix';
import {
    fetchAirtimeRows,
    VOXIMPLANT_STATISTIC_METHOD,
    VoximplantTotalMismatchError,
} from '../../../airtime/lib/voximplant-fetch.util';
import type { VoximplantWindowFilter } from '../../../airtime/types/airtime-statistic.type';
import {
    DAY_STORE_BITRIX_PAGE_PAUSE_MS,
    DAY_STORE_CALLS_MAX_ROWS,
    DAY_STORE_CALLS_RECOUNT_ATTEMPTS,
    DAY_STORE_CALLS_RECOUNT_PAUSE_MS,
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
    /** Пауза перед перечиткой закрытого дня, мс (тесты — 0). */
    recountPauseMs?: number;
}

const sleep = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms));

/**
 * Чтение телефонии для хранилища: все звонки портала (без фильтра по
 * сотрудникам и длительности) за окно и свёртка по местным часам.
 * Постранично по дате начала (как эфир) с паузой, повторы по ID отброшены,
 * total первой страницы — против предела; у закрытого дня уникальных строк
 * ровно total, иначе перечитка (до 3 попыток), затем ошибка дня; идущий
 * день — как дочитка: недобор — предупреждение, следующий запуск лечит.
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

    /** Закрытый день: расхождение с total — перечитать с паузой, затем ошибка. */
    private async read(
        filter: VoximplantWindowFilter,
        what: string,
        exactTotal: boolean,
    ): Promise<CallRollup> {
        for (let attempt = 1; ; attempt += 1) {
            try {
                return await this.readOnce(filter, what, exactTotal);
            } catch (error) {
                const recount =
                    error instanceof VoximplantTotalMismatchError &&
                    attempt < DAY_STORE_CALLS_RECOUNT_ATTEMPTS;
                if (!recount) throw error;
                this.logger.warn(
                    `[${this.domain}] телефония ${what}: ${error.message} ` +
                        `Перечитываю (попытка ${attempt + 1} из ${DAY_STORE_CALLS_RECOUNT_ATTEMPTS}).`,
                );
                await sleep(
                    this.options.recountPauseMs ??
                        DAY_STORE_CALLS_RECOUNT_PAUSE_MS,
                );
            }
        }
    }

    private async readOnce(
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
