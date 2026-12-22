import type { Logger } from '@nestjs/common';
import { runAsBackground } from '@lib/core/call-context';
import {
    DAY_STORE_LOG_TAG,
    DAY_STORE_TOP_UP_CALL_SOURCE,
} from '../constants/day-store.const';
import {
    DAY_STORE_SYNC_OUTCOME,
    type DayStoreDayResult,
} from '../lib/day-store-sync.types';

/** Запуск дочитки портала (замок — как у пути отчёта). */
export type DayStoreTopUpLaunch = (
    domain: string,
) => Promise<DayStoreDayResult>;

/**
 * Дочитки, запущенные в этом процессе: одна на портал и вид — второй
 * запрос берёт ту же, а не ставит вторую. Ждущий (отчёт) ждёт её не дольше
 * заданного и уходит; дочитка доходит в фоне под своим замком, её итог
 * возьмёт следующий отчёт. Сбой дочитки — warn и исход «ошибка», не
 * исключение (фоновый промис не роняет процесс). Дочитка всегда фоновая
 * (`runAsBackground`): отчёт идёт интерактивом, и без явного понижения
 * класс с его таймаутом перешёл бы к дочитке через асинхронный контекст.
 * Не @Injectable: полёты живут в `DayStoreTopUpRegistry` (общем для ворот
 * отчёта, расписания, открытия приложения и Google-таблицы); состояние —
 * только промисы по ключу, без Битрикса.
 */
export class DayStoreTopUpFlights {
    private readonly flights = new Map<string, Promise<DayStoreDayResult>>();

    constructor(
        private readonly title: string,
        private readonly launch: DayStoreTopUpLaunch,
        private readonly logger: Pick<Logger, 'warn'>,
    ) {}

    /** Идёт ли сейчас дочитка этого портала (в этом процессе). */
    isRunning(domain: string): boolean {
        return this.flights.has(domain);
    }

    /** Запустить (или взять идущую) дочитку, не дожидаясь её. */
    start(domain: string): Promise<DayStoreDayResult> {
        const running = this.flights.get(domain);
        if (running) return running;
        const flight = runAsBackground(DAY_STORE_TOP_UP_CALL_SOURCE, () =>
            this.launch(domain),
        )
            .catch((error: unknown): DayStoreDayResult => {
                const message =
                    error instanceof Error ? error.message : String(error);
                this.logger.warn(
                    `${DAY_STORE_LOG_TAG} ${domain} ${this.title}: упала — ${message}`,
                );
                return {
                    day: '',
                    outcome: DAY_STORE_SYNC_OUTCOME.error,
                    rows: 0,
                    message,
                };
            })
            .finally(() => this.flights.delete(domain));
        this.flights.set(domain, flight);
        return flight;
    }

    /** Дочитка (своя или идущая) с ожиданием не дольше `waitMs`; не успела — null. */
    async within(
        domain: string,
        waitMs: number,
    ): Promise<DayStoreDayResult | null> {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<null>(resolve => {
            timer = setTimeout(() => resolve(null), waitMs);
        });
        try {
            return await Promise.race([this.start(domain), timeout]);
        } finally {
            clearTimeout(timer);
        }
    }
}
