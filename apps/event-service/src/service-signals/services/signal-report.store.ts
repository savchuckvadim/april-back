import { Injectable } from '@nestjs/common';
import { RedisService } from '@lib/core/redis/redis.service';
import { ServiceSignal } from '../types/service-signal.type';

/** О чём сообщаем один раз на задачу. */
export type SignalReportKind = 'trial' | 'no-company' | 'failed';

/**
 * Помнит, о чём уже написали в Telegram. Крон видит одну и ту же задачу
 * каждые 10 минут, пока она в окне поиска, а сводка нужна один раз.
 */
@Injectable()
export class SignalReportStore {
    constructor(private readonly redisService: RedisService) {}

    /** Сигналы, о которых по этому поводу ещё не писали. */
    async takeNew<T extends ServiceSignal>(
        domain: string,
        kind: SignalReportKind,
        signals: readonly T[],
        ttlSec: number,
    ): Promise<T[]> {
        const fresh: T[] = [];
        for (const signal of signals) {
            const subject = `${kind}:${signal.taskId}`;
            if (await this.isFirst(domain, subject, ttlSec)) fresh.push(signal);
        }
        return fresh;
    }

    /** Первый раз за срок; Redis не ответил — лучше повторить, чем промолчать. */
    async isFirst(
        domain: string,
        subject: string,
        ttlSec: number,
    ): Promise<boolean> {
        const set = await this.redisService
            .getClient()
            .set(
                `service-signals:reported:${domain}:${subject}`,
                '1',
                'EX',
                ttlSec,
                'NX',
            )
            .catch(() => 'OK');
        return set !== null;
    }
}
