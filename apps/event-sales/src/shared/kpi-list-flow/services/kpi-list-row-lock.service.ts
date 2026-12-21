import { randomUUID } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@lib/core/redis/redis.service';

/**
 * Замок строки списка «ОП KPI» / «ОП История» на время «прочитать целиком
 * → переписать целиком» (`lists.element.update` стирает непереданное).
 * Без замка два писателя одной строки теряют запись друг друга: дописка
 * ссылки смарта (SideFlowKpiRowBinderService) и «Изменить признаки»
 * читают строку, потом пишут её целиком — вторая запись затирает первую.
 */
export const KPI_LIST_ROW_LOCK = {
    keyPrefix: 'kpi-list-row:lock',
    /** Замок сам снимется, если писатель упал (запись строки — секунды). */
    ttlMs: 30_000,
    /** Сколько ждать занятый замок, прежде чем отказаться. */
    waitMs: 10_000,
    pollMs: 250,
} as const;

/** Строка списка: инфоблок и элемент. */
export interface KpiListRowRef {
    readonly iblockId: number | string;
    readonly elementId: number;
}

/** Занятые замки; `release` снимает только свои. */
export interface KpiListRowLease {
    release(): Promise<void>;
}

const NO_LOCK: KpiListRowLease = { release: () => Promise.resolve() };

const sleep = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms));

/**
 * Redis-замки строк по домену и элементу (`SET NX PX`). Несколько строк
 * берутся по порядку ключей — встречного ожидания двух писателей нет.
 * Redis недоступен — работаем без замка (предупреждение в журнал): запись
 * человека важнее страховки. Без bitrix-состояния.
 */
@Injectable()
export class KpiListRowLock {
    private readonly logger = new Logger(KpiListRowLock.name);

    constructor(private readonly redis: RedisService) {}

    /**
     * Занять замки всех строк; null — какую-то строку держат дольше
     * {@link KPI_LIST_ROW_LOCK}.waitMs (занятые к этому моменту снимаются).
     */
    async acquire(
        domain: string,
        rows: readonly KpiListRowRef[],
        waitMs: number = KPI_LIST_ROW_LOCK.waitMs,
    ): Promise<KpiListRowLease | null> {
        const keys = [
            ...new Set(rows.map(row => this.key(domain, row))),
        ].sort();
        const token = randomUUID();
        const taken: string[] = [];
        try {
            for (const key of keys) {
                if (!(await this.take(key, token, waitMs))) {
                    await this.releaseKeys(taken, token);
                    return null;
                }
                taken.push(key);
            }
        } catch (error) {
            await this.releaseKeys(taken, token);
            this.logger.warn(
                `[${domain}] замок строк списка недоступен — пишем без него ` +
                    `(${(error as Error).message})`,
            );
            return NO_LOCK;
        }
        return { release: () => this.releaseKeys(taken, token) };
    }

    private async take(
        key: string,
        token: string,
        waitMs: number,
    ): Promise<boolean> {
        const deadline = Date.now() + waitMs;
        for (;;) {
            const stored = await this.redis
                .getClient()
                .set(key, token, 'PX', KPI_LIST_ROW_LOCK.ttlMs, 'NX');
            if (stored !== null) return true;
            if (Date.now() >= deadline) return false;
            await sleep(KPI_LIST_ROW_LOCK.pollMs);
        }
    }

    private async releaseKeys(keys: string[], token: string): Promise<void> {
        for (const key of keys) {
            try {
                const client = this.redis.getClient();
                if ((await client.get(key)) === token) await client.del(key);
            } catch (error) {
                // Не смертельно: замок снимется сам по TTL.
                this.logger.warn(
                    `замок ${key} не снят: ${(error as Error).message}`,
                );
            }
        }
    }

    private key(domain: string, row: KpiListRowRef): string {
        return `${KPI_LIST_ROW_LOCK.keyPrefix}:${domain}:${row.iblockId}:${row.elementId}`;
    }
}
