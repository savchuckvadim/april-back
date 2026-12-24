/**
 * Одинаковые одновременные запросы в одном процессе ждут один общий
 * результат: десять кликов по одному ИНН дают один поход в DaData.
 * Запись живёт, пока выполняется загрузка; ошибка уходит всем ждущим.
 */
export class SingleFlight<T> {
    private readonly pending = new Map<string, Promise<T>>();

    run(key: string, load: () => Promise<T>): Promise<T> {
        const running = this.pending.get(key);
        if (running) return running;
        const started = load().finally(() => this.pending.delete(key));
        this.pending.set(key, started);
        return started;
    }
}
