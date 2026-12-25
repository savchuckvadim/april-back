import type { Logger } from '@nestjs/common';
import { DAY_STORE_REPORT_LOG_TAG } from '../constants/day-store.const';
import type { DayStoreTopUpKind } from '../lib/day-store-top-up-trust.util';
import {
    DAY_STORE_GATE_DECISION,
    DAY_STORE_GATE_REASON,
    gateDecisionOf,
    observeDayStoreGate,
    type DayStoreGateReason,
} from '../metrics';
import type { DayStoreReportQuery } from './day-store-report-query.type';

/**
 * Один проход отчёта через хранилище: строки журнала (почему из Битрикса,
 * за сколько из хранилища) и метрики ворот — решение, причина, ожидание.
 * Только наблюдает: решают ворота. Не @Injectable: живёт один запрос.
 */
export class DayStoreReportVisit {
    private readonly startedAt = Date.now();
    private waitedMs: number | null = null;
    private noted: DayStoreGateReason | null = null;

    constructor(
        readonly query: DayStoreReportQuery,
        readonly kind: DayStoreTopUpKind,
        private readonly logger: Pick<Logger, 'log' | 'warn'>,
    ) {}

    /** Причина решения кодом; последняя названная — окончательная. */
    readonly because = (reason: DayStoreGateReason): void => {
        this.noted = reason;
    };

    /** Ворота решили окончательно: дальше — чтение строк, не ожидание. */
    decided(): void {
        this.waitedMs ??= Date.now() - this.startedAt;
    }

    /** Хранилищу не верим: причина словами — в журнал. */
    refused(reason: string): null {
        this.decided();
        this.log(`считаем из Битрикса — ${reason}`);
        return null;
    }

    log(text: string): void {
        this.logger.log(`${this.head()}: ${text}`);
    }

    warn(text: string): void {
        this.logger.warn(`${this.head()}: ${text}`);
    }

    /**
     * Любое исключение пути хранилища — warn с причиной и null (из
     * Битрикса). Посчитано из хранилища — одна строка info со временем
     * (доля «из хранилища» видна рядом со строками «считаем из Битрикса»).
     */
    async run<T>(work: () => Promise<T | null>): Promise<T | null> {
        try {
            const result = await work();
            if (result !== null) {
                this.log(`из хранилища за ${Date.now() - this.startedAt} мс`);
            }
            this.count(result !== null);
            return result;
        } catch (error) {
            this.warn(
                `считаем из Битрикса — сбой хранилища: ${(error as Error).message}`,
            );
            this.because(DAY_STORE_GATE_REASON.storeError);
            this.count(false);
            return null;
        }
    }

    /**
     * Причина не названа — ворота открылись сразу или, если числа всё же из
     * Битрикса, упали сами (сбой ожидания при раннем ответе).
     */
    private count(fromStore: boolean): void {
        this.decided();
        const fallback = fromStore
            ? DAY_STORE_GATE_REASON.ready
            : DAY_STORE_GATE_REASON.storeError;
        const reason = this.noted ?? fallback;
        const agrees =
            (gateDecisionOf(reason) === DAY_STORE_GATE_DECISION.store) ===
            fromStore;
        observeDayStoreGate(
            this.query.domain,
            this.kind,
            agrees ? reason : fallback,
            this.waitedMs ?? 0,
        );
    }

    /** Начало строки журнала: тег, портал, кто спрашивает, период. */
    private head(): string {
        const { domain, label, from, to } = this.query;
        return `${DAY_STORE_REPORT_LOG_TAG} ${domain} ${label ?? this.kind} ${from}…${to}`;
    }
}
