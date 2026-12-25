const MINUTE_MS = 60_000;

/**
 * Частота в памяти процесса: не больше `max` раз в минуту на ключ. Счётчики
 * живут одно окно и разом сбрасываются; ключей за окно — не больше
 * `maxKeys`, поэтому перебором адресов память не занять.
 */
export class MinuteRateLimiter {
    private readonly counts = new Map<string, number>();
    private windowStartedAt = 0;

    constructor(
        private readonly max: number,
        private readonly maxKeys: number,
    ) {}

    /** true — можно, и попытка учтена; false — потолок окна. */
    tryConsume(key: string, now: number = Date.now()): boolean {
        if (Math.abs(now - this.windowStartedAt) >= MINUTE_MS) {
            this.counts.clear();
            this.windowStartedAt = now;
        }
        const used = this.counts.get(key) ?? 0;
        if (used >= this.max) return false;
        if (used === 0 && this.counts.size >= this.maxKeys) return false;
        this.counts.set(key, used + 1);
        return true;
    }
}
