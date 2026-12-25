/**
 * Ранний ответ ворот — отчёт по частям (план первой загрузки, 1б; решение
 * владельца 22.12): идущая дочитка не закончилась за ~3 с — отчёт сразу
 * берёт числа хранилища на момент последней удачной дочитки (`asOf`, на
 * экране «Данные на ЧЧ:ММ — обновляем…»), а окончательное решение ворот —
 * тот же срок ожидания и то же правило доверия, что без раннего ответа, —
 * приходит промисом `settled`: верим — отчёт пересчитывает числа из базы
 * (без Битрикса) и шлёт итог; не верим — считает из Битрикса, как раньше.
 *
 * Границы — раннего ответа нет, ворота ждут, как без него: сегодня удачной
 * дочитки не было, её данные раньше начала местного дня портала или старше
 * 2 ч, замок держит перечитка по просьбе человека, состояние не прочиталось.
 * «Пересчитать» (отметка перечитки) и неготовые прошлые дни отсекаются
 * раньше — до дочитки, как сейчас.
 *
 * Досылка итога живёт в памяти процесса (промис идущей дочитки и ждущий его
 * расчёт): при выкладке посреди ожидания итог не придёт — на экране
 * останутся предварительные цифры с подписью, конверт `partial` истечёт за
 * свой TTL, следующее открытие или опрос посчитает заново. Это допустимо
 * (план, 1б). Чистые функции и порты ворот, без Битрикса.
 */
import type { KpiDaySyncRepository } from '@lib/kpi-day-store';
import {
    DAY_STORE_GATE_EARLY_AFTER_MS,
    DAY_STORE_GATE_EARLY_MAX_AGE_MS,
} from '../constants/day-store-gate.const';
import { portalHourStart } from '../lib/day-store-clock.util';
import {
    DAY_STORE_TOP_UP_SOURCES,
    type DayStoreTopUpKind,
} from '../lib/day-store-top-up-trust.util';

/** Решение ворот без раннего ответа: верим хранилищу или причина «нет». */
export type DayStoreGateSettled =
    | { ready: true; portalId: bigint }
    | { ready: false; reason: string };

/** Ранний ответ: числа хранилища предварительные, итог — после дочитки. */
export interface DayStoreGateProvisional {
    /**
     * До какого момента записи в хранилище полны: курсор (`syncedAt`)
     * последней удачной дочитки за сегодня.
     */
    asOf: Date;
    /**
     * Решение ворот, когда идущая дочитка закончится (в пределах того же
     * срока ожидания). Не отклоняется: сбой — «не верим» с причиной.
     */
    settled: Promise<DayStoreGateSettled>;
}

/** Ответ ворот: решение или ранний ответ (только `early` и `long`). */
export type DayStoreGateResult =
    | {
          ready: true;
          portalId: bigint;
          provisional?: DayStoreGateProvisional;
          /**
           * Второй ответ ворот: периоду верим, но эти дни ДО его начала не
           * готовы (просили историю, `historyDays`) — «К исполнению» из
           * хранилища считать нельзя. Нет поля — история готова или не
           * просили.
           */
          unreadyHistory?: readonly string[];
      }
    | { ready: false; reason: string };

/** Чей ранний ответ: портал, вид дочитки, сегодня портала, момент запроса. */
export interface DayStoreGateEarlyInput {
    domain: string;
    kind: DayStoreTopUpKind;
    portalId: bigint;
    today: string;
    now: Date;
}

/** Что читает ранний ответ: курсор дочитки и замок перечитки. */
export interface DayStoreGateEarlyDeps {
    syncs: Pick<KpiDaySyncRepository, 'findDay'>;
    /** Замок держит перечитка по просьбе человека — причина; иначе null. */
    rereading: () => Promise<string | null>;
}

/**
 * Данные последней удачной дочитки годятся для раннего ответа: не раньше
 * начала местного дня портала и не старше 2 ч — момент `asOf`; иначе null.
 */
export function provisionalAsOf(
    domain: string,
    today: string,
    dataAt: Date | null,
    now: Date,
): Date | null {
    if (dataAt === null) return null;
    if (dataAt.getTime() < portalHourStart(domain, today, 0).getTime()) {
        return null;
    }
    return now.getTime() - dataAt.getTime() > DAY_STORE_GATE_EARLY_MAX_AGE_MS
        ? null
        : dataAt;
}

/**
 * Ранний ответ ворот: решение пришло за ~3 с — оно само (без раннего
 * ответа); нет и границы позволяют — числа на `asOf` и решение промисом;
 * иначе — ждать решение, как без раннего ответа.
 */
export async function earlyGateAnswer(
    input: DayStoreGateEarlyInput,
    settled: Promise<DayStoreGateSettled>,
    deps: DayStoreGateEarlyDeps,
): Promise<DayStoreGateResult> {
    if (await settlesWithin(settled, DAY_STORE_GATE_EARLY_AFTER_MS)) {
        return settled;
    }
    const asOf = await earlyAsOf(input, deps).catch(() => null);
    if (asOf === null) return settled;
    return {
        ready: true,
        portalId: input.portalId,
        provisional: {
            asOf,
            settled: settled.catch(
                (error: unknown): DayStoreGateSettled => ({
                    ready: false,
                    reason: `дочитка не дождалась: ${error instanceof Error ? error.message : String(error)}`,
                }),
            ),
        },
    };
}

/** Момент данных для раннего ответа или null (граница — ждать, как раньше). */
async function earlyAsOf(
    input: DayStoreGateEarlyInput,
    deps: DayStoreGateEarlyDeps,
): Promise<Date | null> {
    if (await deps.rereading()) return null;
    const cursor = await deps.syncs.findDay(
        input.portalId,
        input.today,
        DAY_STORE_TOP_UP_SOURCES[input.kind].cursor,
    );
    return provisionalAsOf(
        input.domain,
        input.today,
        cursor?.syncedAt ?? null,
        input.now,
    );
}

/** Промис решился (как угодно) не дольше чем за `ms`. */
async function settlesWithin(
    promise: Promise<unknown>,
    ms: number,
): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<false>(resolve => {
        timer = setTimeout(() => resolve(false), ms);
    });
    try {
        return await Promise.race([
            promise.then(
                () => true,
                () => true,
            ),
            timeout,
        ]);
    } finally {
        clearTimeout(timer);
    }
}
