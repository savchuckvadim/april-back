import { Injectable, Logger } from '@nestjs/common';
import { DayStoreCallsTopUpService } from '../calls/services/day-store-calls-top-up.service';
import { DayStoreTopUpFlights } from '../report-source/day-store-top-up-flights';
import {
    DAY_STORE_TOP_UP_KIND,
    type DayStoreTopUpKind,
} from '../lib/day-store-top-up-trust.util';
import { timedTopUp } from '../metrics';
import { DayStoreTopUpService } from './day-store-top-up.service';

/**
 * Общий реестр полётов дочитки процесса: одна дочитка на портал и вид
 * (записи, звонки). Её берут ворота отчёта, дочитка по расписанию,
 * дочитка при открытии приложения и запись в Google-таблицу — вторая
 * просьба к тому же порталу присоединяется к идущей дочитке, а не ждёт
 * замок записи. Внутри — только промисы по ключу, без Битрикса; дочитка
 * идёт без долгого ожидания замка (`noLockWait`).
 */
@Injectable()
export class DayStoreTopUpRegistry {
    private readonly logger = new Logger(DayStoreTopUpRegistry.name);
    private readonly flights: Record<DayStoreTopUpKind, DayStoreTopUpFlights>;

    constructor(
        eventsTopUp: DayStoreTopUpService,
        callsTopUp: DayStoreCallsTopUpService,
    ) {
        const options = { noLockWait: true };
        this.flights = {
            [DAY_STORE_TOP_UP_KIND.events]: new DayStoreTopUpFlights(
                'дочитка',
                (domain, trigger) =>
                    timedTopUp(domain, trigger, () =>
                        eventsTopUp.topUp(domain, options),
                    ),
                this.logger,
            ),
            [DAY_STORE_TOP_UP_KIND.calls]: new DayStoreTopUpFlights(
                'дочитка звонков',
                domain => callsTopUp.topUp(domain, options),
                this.logger,
            ),
        };
    }

    /** Идёт ли дочитка портала любого вида (записи или звонки). */
    hasRunning(domain: string): boolean {
        return Object.values(this.flights).some(flights =>
            flights.isRunning(domain),
        );
    }

    /** Полёты дочитки нужного вида: `start`, `within`. */
    of(kind: DayStoreTopUpKind): DayStoreTopUpFlights {
        return this.flights[kind];
    }
}
