import type { Logger } from '@nestjs/common';
import {
    CALL_CLASS,
    isAwaitedByPerson,
    runWithCallContext,
    type CallContext,
} from '@lib/core/call-context';
import {
    DAY_STORE_LOG_TAG,
    DAY_STORE_TOP_UP_CALL_SOURCE,
} from '../constants/day-store.const';
import {
    DAY_STORE_SYNC_OUTCOME,
    type DayStoreDayResult,
} from '../lib/day-store-sync.types';
import {
    DAY_STORE_TOP_UP_TRIGGER,
    type DayStoreTopUpTrigger,
} from '../metrics';

/** Запуск дочитки портала (замок — как у пути отчёта); кто — для метрики. */
export type DayStoreTopUpLaunch = (
    domain: string,
    trigger: DayStoreTopUpTrigger,
) => Promise<DayStoreDayResult>;

/** Идущая дочитка: итог и контекст вызова всей её работы. */
interface DayStoreTopUpFlight {
    result: Promise<DayStoreDayResult>;
    context: CallContext;
}

/**
 * Дочитки, запущенные в этом процессе: одна на портал и вид — второй
 * запрос берёт ту же, а не ставит вторую. Ждущий (отчёт) ждёт её не дольше
 * заданного и уходит; дочитка доходит в фоне под своим замком, её итог
 * возьмёт следующий отчёт. Сбой дочитки — warn и исход «ошибка», не
 * исключение (фоновый промис не роняет процесс). Дочитка всегда фоновая
 * (свой фоновый контекст): отчёт идёт интерактивом, и без явного понижения
 * класс с его таймаутом перешёл бы к дочитке через асинхронный контекст.
 *
 * Ждёт её человек (`within` из HTTP-отчёта или очереди его отчёта —
 * `isAwaitedByPerson`) — дочитка помечается «ждёт человек» (класс остаётся
 * фоновым): место фона портала пропускает её сразу, и она не уступает
 * чтению задач того же отчёта (разбор П17(б)). Пометка ставится и на уже
 * идущую дочитку (её запустило открытие приложения или расписание):
 * контекст — один объект на всю её работу. Запуск без ожидания (`start`)
 * пометки не ставит.
 *
 * Кто просит (`trigger`; не задан — отчёт) — только для метрики дочитки:
 * считается запустивший, присоединившийся её не меняет.
 *
 * Не @Injectable: полёты живут в `DayStoreTopUpRegistry` (общем для ворот
 * отчёта, расписания, открытия приложения и Google-таблицы); состояние —
 * только промисы по ключу, без Битрикса.
 */
export class DayStoreTopUpFlights {
    private readonly flights = new Map<string, DayStoreTopUpFlight>();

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
    start(
        domain: string,
        trigger: DayStoreTopUpTrigger = DAY_STORE_TOP_UP_TRIGGER.report,
    ): Promise<DayStoreDayResult> {
        return this.flight(domain, trigger).result;
    }

    /** Дочитка (своя или идущая) с ожиданием не дольше `waitMs`; не успела — null. */
    async within(
        domain: string,
        waitMs: number,
    ): Promise<DayStoreDayResult | null> {
        const flight = this.flight(domain, DAY_STORE_TOP_UP_TRIGGER.report);
        if (isAwaitedByPerson()) flight.context.awaitedByPerson = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<null>(resolve => {
            timer = setTimeout(() => resolve(null), waitMs);
        });
        try {
            return await Promise.race([flight.result, timeout]);
        } finally {
            clearTimeout(timer);
        }
    }

    private flight(
        domain: string,
        trigger: DayStoreTopUpTrigger,
    ): DayStoreTopUpFlight {
        const running = this.flights.get(domain);
        if (running) return running;
        const context: CallContext = {
            callClass: CALL_CLASS.background,
            source: DAY_STORE_TOP_UP_CALL_SOURCE,
        };
        const result = runWithCallContext(context, () =>
            this.launch(domain, trigger),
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
        const flight: DayStoreTopUpFlight = { result, context };
        this.flights.set(domain, flight);
        return flight;
    }
}
