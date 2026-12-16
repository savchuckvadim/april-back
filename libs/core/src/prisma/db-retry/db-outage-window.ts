/** Чем закончился сбой: сколько длился и сколько запросов его переждали. */
export interface DbOutageSummary {
    lastedMs: number;
    waited: number;
}

/**
 * Общее на процесс «окно сбоя» базы.
 *
 * Отсчёт ожидания идёт от первой ошибки связи, а не от каждого запроса: если база
 * не вернулась за отведённое время, новые запросы получают ошибку сразу, а не
 * копятся каждый на свои 20 секунд. Первый же успешный запрос закрывает окно.
 *
 * Окно не живёт вечно: если ошибок не было дольше времени ожидания, следующая
 * ошибка — уже новый сбой со своим отсчётом (иначе редкий запрос после давнего
 * сбоя остался бы без повтора).
 */
export class DbOutageWindow {
    private startedAt: number | null = null;
    private lastFailureAt = 0;
    private waited = 0;
    private exhaustedReported = false;

    constructor(private readonly maxWaitMs: number) {}

    /**
     * Ошибка связи с базой.
     * waitUntil — до какого момента можно ждать; opened — с этой ошибки начался
     * новый сбой.
     */
    noteFailure(now: number): { waitUntil: number; opened: boolean } {
        const stale = now - this.lastFailureAt > this.maxWaitMs;
        const opened = this.startedAt === null || stale;
        if (opened) {
            this.startedAt = now;
            this.waited = 0;
            this.exhaustedReported = false;
        }
        this.lastFailureAt = now;
        return { waitUntil: (this.startedAt ?? now) + this.maxWaitMs, opened };
    }

    /**
     * Идёт ли сбой прямо сейчас: до какого момента можно ждать базу.
     * null — сбоя нет или время ожидания уже вышло.
     */
    waitUntil(now: number): number | null {
        if (this.startedAt === null) return null;
        const until = this.startedAt + this.maxWaitMs;
        return now < until ? until : null;
    }

    /** Запрос остался ждать базу (для итоговой записи в журнал). */
    noteWaiting(): void {
        this.waited += 1;
    }

    /** Успешный запрос: закрывает окно. Возвращает итог сбоя, если он был. */
    noteSuccess(now: number): DbOutageSummary | null {
        if (this.startedAt === null) return null;
        const summary = { lastedMs: now - this.startedAt, waited: this.waited };
        this.startedAt = null;
        return summary;
    }

    /** true один раз за сбой — когда время ожидания вышло, а база не вернулась. */
    shouldReportExhausted(now: number): boolean {
        if (this.startedAt === null || this.exhaustedReported) return false;
        if (now < this.startedAt + this.maxWaitMs) return false;
        this.exhaustedReported = true;
        return true;
    }
}
