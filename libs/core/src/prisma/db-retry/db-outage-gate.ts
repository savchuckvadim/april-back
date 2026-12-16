import { DB_RETRY_GATE_POLL_MS } from './db-retry.config';
import { dbRetryDelayMs } from './db-retry-delay';
import { DbRetryEvents } from './db-retry-events';
import { DbOutageWindow } from './db-outage-window';

export interface DbOutageGateDeps {
    window: DbOutageWindow;
    now: () => number;
    sleep: (ms: number) => Promise<void>;
    /** Число от 0 до 1 — разброс паузы */
    random: () => number;
    /** Лёгкий запрос «база принимает запись?» (db-write-probe.ts) */
    probe: () => Promise<boolean>;
    events: DbRetryEvents;
}

/**
 * «Вход» для записей на время сбоя базы.
 *
 * Запись нельзя повторять после обрыва связи: неизвестно, выполнилась ли она. Поэтому
 * пока идёт сбой, запись не отправляется вовсе — ждёт здесь, пока база не начнёт
 * принимать запись (или не выйдет общее время ожидания), и только потом делает попытку.
 *
 * Чтобы узнать, что база вернулась, одна на весь процесс проверка шлёт лёгкий запрос.
 * Ждущие смотрят только на окно сбоя: если проверка зависнет вместе с сетью, они всё
 * равно выйдут по сроку.
 */
export class DbOutageGate {
    private probing = false;

    constructor(private readonly deps: DbOutageGateDeps) {}

    /** Идёт сбой — ждать, пока база не вернётся или не выйдет время ожидания. */
    async hold(): Promise<void> {
        const { window, now, sleep } = this.deps;
        if (window.waitUntil(now()) === null) return;

        window.noteWaiting();
        for (;;) {
            const until = window.waitUntil(now());
            if (until === null) return;
            this.ensureProbe();
            await sleep(Math.min(DB_RETRY_GATE_POLL_MS, until - now()));
        }
    }

    private ensureProbe(): void {
        if (this.probing) return;
        this.probing = true;
        void this.probeUntilBack().finally(() => {
            this.probing = false;
        });
    }

    private async probeUntilBack(): Promise<void> {
        const { window, now, sleep, random, events } = this.deps;
        for (let attempt = 0; window.waitUntil(now()) !== null; attempt += 1) {
            if (await this.acceptsWrites()) {
                const summary = window.noteSuccess(now());
                if (summary) events.recovered(summary);
                return;
            }
            // Сбой продолжается. Без этой отметки окно «устарело» бы, пока записи
            // ждут, и первая же ошибка после срока открыла бы новое ожидание.
            if (window.waitUntil(now()) !== null) window.noteFailure(now());
            await sleep(dbRetryDelayMs(attempt, random()));
        }
    }

    /** Любая ошибка проверки значит одно: записи пока отпускать нельзя. */
    private async acceptsWrites(): Promise<boolean> {
        try {
            return await this.deps.probe();
        } catch {
            return false;
        }
    }
}
