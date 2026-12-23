import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@lib/core/redis/redis.service';
import { POZVON_PENDING_TTL_SEC } from '../pozvon.const';
import { PozvonTarget, pozvonTargetKey } from '../lib/pozvon-targets';

const KEY_PREFIX = 'event-sales:pozvon:pending';

/**
 * Список «запуск принят и ждёт очереди» — по целям прозвона.
 *
 * Зачем: метку «поставлен в очередь» прозвон стирает только после записи, а
 * в очереди запуск может простоять дольше порога подстраховки (сотни
 * запусков разом, пачка «перезапустить всех» впереди). Без этого списка
 * подстраховка сочла бы медленный запуск потерянным и дослала второй
 * (урок ХО, gsr 20.11.2026).
 */
@Injectable()
export class PozvonLaunchRegistry {
    private readonly logger = new Logger(PozvonLaunchRegistry.name);

    constructor(private readonly redis: RedisService) {}

    /** Отметить: запуск принят. Redis не ответил — запуск всё равно идёт. */
    async markPending(
        domain: string,
        target: PozvonTarget,
        launchId: string,
    ): Promise<void> {
        try {
            await this.redis
                .getClient()
                .set(
                    this.key(domain, target),
                    launchId,
                    'EX',
                    POZVON_PENDING_TTL_SEC,
                );
        } catch (error) {
            this.logger.warn(
                `[pozvon][приём] ${domain}: отметка «принято» не записана (${(error as Error).message})`,
                { domain },
            );
        }
    }

    /**
     * Какие из целей ждут очереди. null — Redis не ответил: подстраховка
     * тогда ничего не досылает (лишняя досылка хуже пропущенного тика).
     */
    async pending(
        domain: string,
        targets: readonly PozvonTarget[],
    ): Promise<Set<string> | null> {
        if (!targets.length) return new Set();
        try {
            const values = await this.redis
                .getClient()
                .mget(...targets.map(target => this.key(domain, target)));
            return new Set(
                targets
                    .filter(
                        (_target, i) =>
                            values[i] !== null && values[i] !== undefined,
                    )
                    .map(pozvonTargetKey),
            );
        } catch (error) {
            this.logger.warn(
                `[pozvon][подстраховка] ${domain}: список «принято» не прочитан (${(error as Error).message})`,
                { domain },
            );
            return null;
        }
    }

    /** Снять отметку: запуск обработан (успешно или нет). */
    async clear(
        domain: string,
        targets: readonly PozvonTarget[],
    ): Promise<void> {
        if (!targets.length) return;
        try {
            await this.redis
                .getClient()
                .del(...targets.map(target => this.key(domain, target)));
        } catch (error) {
            // Отметка истечёт сама: подстраховка просто подождёт подольше.
            this.logger.warn(
                `[pozvon] ${domain}: отметки «принято» не сняты (${(error as Error).message})`,
                { domain },
            );
        }
    }

    private key(domain: string, target: PozvonTarget): string {
        return `${KEY_PREFIX}:${domain.replace(/\./g, '_')}:${pozvonTargetKey(target)}`;
    }
}
