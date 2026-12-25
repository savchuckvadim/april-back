import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@/core/redis/redis.service';
import type { ReportRecountKey } from '../cache/report-recount-mark.service';
import {
    REPORT_WAITERS_PREFIX,
    REPORT_WAITERS_TTL_MS,
} from '../constants/report-queue.const';

/** Чей результат ждут: пространство кэша, портал, ключ результата. */
export type ReportWaitKey = ReportRecountKey;

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/**
 * Сокеты, ждущие результат ключа (7в плана первой загрузки): одинаковые
 * запросы отчёта, звонков и дайджеста схлопываются в одну задачу, и без
 * набора «готово» получал бы только сокет первого запроса.
 *
 * Хранение — сортированное множество Redis (общее для всех узлов: запрос
 * пришёл на один, задачу взял другой — набор тот же). Член — id сокета, вес —
 * когда он перестаёт считаться ждущим (сейчас + `REPORT_WAITERS_TTL_MS`);
 * у ключа тот же TTL — брошенный набор исчезает сам. Повторный запрос того
 * же сокета (опрос) продлевает его срок.
 *
 * Сбой Redis — не сбой отчёта: запись — предупреждение, чтение — пустой
 * набор (тогда «готово» уходит только сокету задачи, как раньше). Без
 * bitrix-состояния.
 */
@Injectable()
export class ReportWaitersStore {
    private readonly logger = new Logger(ReportWaitersStore.name);

    constructor(private readonly redisService: RedisService) {}

    /** Сокет ждёт результат ключа (запрос не получил итог из кэша). */
    async add(
        at: ReportWaitKey,
        socketId: string,
        now = Date.now(),
    ): Promise<void> {
        const key = this.keyOf(at);
        try {
            await this.redisService
                .getClient()
                .multi()
                .zadd(key, now + REPORT_WAITERS_TTL_MS, socketId)
                .zremrangebyscore(key, 0, now)
                .pexpire(key, REPORT_WAITERS_TTL_MS)
                .exec();
        } catch (error) {
            this.warn(at, 'сокет не записан', error);
        }
    }

    /** Сокеты, которые ещё ждут результат ключа. */
    async list(at: ReportWaitKey, now = Date.now()): Promise<string[]> {
        try {
            return await this.redisService
                .getClient()
                .zrangebyscore(this.keyOf(at), now, '+inf');
        } catch (error) {
            this.warn(at, 'набор не прочитан', error);
            return [];
        }
    }

    /** Убрать сокеты из набора (получили итог или отключились). */
    async remove(
        at: ReportWaitKey,
        socketIds: readonly string[],
    ): Promise<void> {
        if (!socketIds.length) return;
        try {
            await this.redisService
                .getClient()
                .zrem(this.keyOf(at), ...socketIds);
        } catch (error) {
            this.warn(at, 'сокеты не убраны', error);
        }
    }

    private warn(at: ReportWaitKey, what: string, error: unknown): void {
        this.logger.warn(
            `[${at.domain}] ждущие ${at.app}: ${what} — ${messageOf(error)}`,
        );
    }

    private keyOf(at: ReportWaitKey): string {
        return `${REPORT_WAITERS_PREFIX}:${at.app}:${at.domain}:${at.resultKey}`;
    }
}
