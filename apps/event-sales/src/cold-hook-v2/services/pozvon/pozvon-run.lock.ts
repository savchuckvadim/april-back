import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@lib/core/redis/redis.service';

/** Сколько держим замок прогона прозвона. */
export const POZVON_RUN_LOCK_TTL_SECONDS = 10 * 60;

const KEY_PREFIX = 'event-sales:pozvon-run';

/**
 * «Прогон прозвона по этому порталу уже идёт».
 *
 * Зачем: прозвон запускают пачкой на сотни сделок, и два нажатия подряд
 * дали бы два круга смены стадий по одним и тем же клиентам — робот
 * автодозвона получил бы двойной старт, а сделки прошли бы «Дозвон →
 * Прозвон» дважды. Очередь сериализует окна одного портала, но запрос в
 * очередь можно положить и дважды.
 *
 * Redis недоступен — прогон идёт, как будто замка нет: потерянный прогон
 * хуже лишнего (так же устроен {@link OpenCardOnceGuard}).
 */
@Injectable()
export class PozvonRunLock {
    private readonly logger = new Logger(PozvonRunLock.name);

    constructor(private readonly redis: RedisService) {}

    /** true — замок взят, прогон можно начинать. */
    async acquire(domain: string): Promise<boolean> {
        try {
            const client = this.redis.getClient();
            const taken = await client.set(
                this.key(domain),
                String(Date.now()),
                'EX',
                POZVON_RUN_LOCK_TTL_SECONDS,
                'NX',
            );
            if (taken === null) {
                this.logger.warn(
                    `[pozvon] ${domain}: прогон уже идёт — повторный запуск отклонён`,
                    { domain },
                );
                return false;
            }
            return true;
        } catch (error) {
            this.logger.warn(
                `[pozvon] ${domain}: замок прогона не проверен (${(error as Error).message}) — идём без него`,
                { domain },
            );
            return true;
        }
    }

    /** Снять замок: прогон закончился (в том числе с ошибкой). */
    async release(domain: string): Promise<void> {
        try {
            await this.redis.getClient().del(this.key(domain));
        } catch (error) {
            // Замок истечёт сам по TTL — молчим, это не ошибка прогона.
            this.logger.warn(
                `[pozvon] ${domain}: замок прогона не снят (${(error as Error).message})`,
            );
        }
    }

    private key(domain: string): string {
        return `${KEY_PREFIX}:${domain.replace(/\./g, '_')}`;
    }
}
