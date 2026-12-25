/** Ожидание дочитки воротами отчёта: сколько ждать и как. */
import {
    DAY_STORE_GATE_RELEASED_RETRIES,
    DAY_STORE_GATE_REPORT_WAIT_MS,
    DAY_STORE_GATE_RETRY_PAUSE_MS,
    DAY_STORE_GATE_WAIT,
    type DayStoreGateWait,
} from '../constants/day-store-gate.const';
import {
    DAY_STORE_LOCK_SHORT_KINDS,
    DAY_STORE_REPORT_CLOSED_TOP_UP_MAX_WAIT_MS,
    DAY_STORE_REPORT_TOP_UP_WAIT_MS,
} from '../constants/day-store.const';
import type { DayStoreDayResult } from '../lib/day-store-sync.types';
import {
    DAY_STORE_TOP_UP_VERDICT,
    topUpVerdict,
} from '../lib/day-store-top-up-trust.util';
import type { DayStoreLockService } from '../services/day-store-lock.service';
import type { DayStoreTopUpFlights } from './day-store-top-up-flights';

/** Чей отчёт ждёт: портал, срок ожидания, последний день периода. */
export interface DayStoreTopUpWaitInput {
    domain: string;
    wait: DayStoreGateWait;
    to: string;
}

/**
 * Сколько ждать дочитку: `long` — 180 с для любого периода; `short` — как
 * раньше: открытый день 20 с, закрытый 90 с.
 */
export const reportWaitMs = (
    input: DayStoreTopUpWaitInput,
    today: string,
): number => {
    if (input.wait === DAY_STORE_GATE_WAIT.long) {
        return DAY_STORE_GATE_REPORT_WAIT_MS;
    }
    return input.to < today
        ? DAY_STORE_REPORT_CLOSED_TOP_UP_MAX_WAIT_MS
        : DAY_STORE_REPORT_TOP_UP_WAIT_MS;
};

/** Короткая пауза между повторами ожидания (замок не опрашиваем вхолостую). */
const pause = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms));

/**
 * Ждёт дочитку (свою или идущую) не дольше `waitMs`; не успела — null.
 * `long`: замок держит соседняя КОРОТКАЯ дочитка (Google-таблица, сверка,
 * расписание) или уже никто (соседка отпустила замок, пока мы смотрели) —
 * это не отказ, а повод ждать дальше в пределах того же срока (потом
 * ворота перепроверят попытки); держит долгая работа — исход «занято»
 * остаётся («идёт загрузка»). `short` — одно ожидание.
 */
export async function awaitTopUp(
    input: DayStoreTopUpWaitInput,
    waitMs: number,
    flights: DayStoreTopUpFlights,
    locks: DayStoreLockService,
): Promise<DayStoreDayResult | null> {
    const deadline = Date.now() + waitMs;
    let result = await flights.within(input.domain, waitMs);
    let releasedRetries = 0;
    while (
        result !== null &&
        input.wait === DAY_STORE_GATE_WAIT.long &&
        topUpVerdict(result.outcome) === DAY_STORE_TOP_UP_VERDICT.busy
    ) {
        const holder = await locks.holder(input.domain);
        if (holder && !DAY_STORE_LOCK_SHORT_KINDS.includes(holder.kind)) {
            break;
        }
        // Замок уже свободен — соседка отпустила его до проверки: повтор,
        // но не бесконечный (замок не должен «мигать» все 180 с).
        if (!holder && ++releasedRetries > DAY_STORE_GATE_RELEASED_RETRIES) {
            break;
        }
        const left = deadline - Date.now() - DAY_STORE_GATE_RETRY_PAUSE_MS;
        if (left <= 0) return null;
        await pause(DAY_STORE_GATE_RETRY_PAUSE_MS);
        result = await flights.within(input.domain, left);
    }
    return result;
}
