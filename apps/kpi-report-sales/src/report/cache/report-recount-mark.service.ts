import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@/core/redis/redis.service';
import {
    REPORT_RECOUNT_GENERATION_PREFIX,
    REPORT_RECOUNT_GENERATION_TTL_MS,
    REPORT_RECOUNT_MARK_PREFIX,
    REPORT_RECOUNT_MARK_TTL_MS,
} from '../constants/report-queue.const';

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/** Продлить отметку, только если она своя (значение — id задачи пересчёта). */
export const REPORT_RECOUNT_RENEW_SCRIPT =
    "if redis.call('get', KEYS[1]) == ARGV[1] then " +
    "return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end";

/** Снять отметку, только если она своя. */
export const REPORT_RECOUNT_RELEASE_SCRIPT =
    "if redis.call('get', KEYS[1]) == ARGV[1] then " +
    "return redis.call('del', KEYS[1]) else return 0 end";

/**
 * Снять отметку, только если она своя и поколение не менялось с проверки
 * (нет метки поколения — сравнивается с пустой строкой).
 */
export const REPORT_RECOUNT_RELEASE_STALE_SCRIPT =
    "if redis.call('get', KEYS[1]) == ARGV[1] and " +
    "(redis.call('get', KEYS[2]) or '') == ARGV[2] then " +
    "return redis.call('del', KEYS[1]) else return 0 end";

/** Адрес отметки: пространство кэша, портал, ключ результата. */
export interface ReportRecountKey {
    app: string;
    domain: string;
    resultKey: string;
}

/**
 * Отметка «идёт пересчёт» на ключ результата отчёта в Redis (режим
 * хранилища `on`): ставится, когда «Пересчитать» пришло при уже
 * выполняющейся обычной задаче; значение — id задачи пересчёта, продлить
 * и снять её может только эта задача (Lua). Рядом — метка поколения
 * (момент нажатия): обычная задача, начатая раньше, не пишет результат
 * даже после снятия отметки. Сбой чтения — «отметки нет» (как раньше).
 */
@Injectable()
export class ReportRecountMarkService {
    private readonly logger = new Logger(ReportRecountMarkService.name);

    constructor(private readonly redisService: RedisService) {}

    /** Нажатие при идущей обычной задаче: отметка с токеном и поколение. */
    async begin(at: ReportRecountKey, token: string, now: Date): Promise<void> {
        await this.redisService
            .getClient()
            .multi()
            .set(this.markKey(at), token, 'PX', REPORT_RECOUNT_MARK_TTL_MS)
            .set(
                this.generationKey(at),
                String(now.getTime()),
                'PX',
                REPORT_RECOUNT_GENERATION_TTL_MS,
            )
            .exec();
    }

    /** Задача пересчёта взялась в работу (и при повторе) — продлить свою. */
    async renew(at: ReportRecountKey, token: string): Promise<void> {
        await this.redisService
            .getClient()
            .eval(
                REPORT_RECOUNT_RENEW_SCRIPT,
                1,
                this.markKey(at),
                token,
                String(REPORT_RECOUNT_MARK_TTL_MS),
            )
            .catch((error: unknown) => this.warn(at, 'не продлена', error));
    }

    /** Пересчёт закончен (или не поставлен) — снять только свою отметку. */
    async release(at: ReportRecountKey, token: string): Promise<void> {
        await this.redisService
            .getClient()
            .eval(REPORT_RECOUNT_RELEASE_SCRIPT, 1, this.markKey(at), token)
            .catch((error: unknown) => this.warn(at, 'не снята', error));
    }

    /** Метка поколения ключа (момент последнего нажатия); нет или сбой — null. */
    async generationOf(at: ReportRecountKey): Promise<string | null> {
        try {
            return await this.redisService
                .getClient()
                .get(this.generationKey(at));
        } catch (error) {
            this.warn(at, 'поколение не прочитано', error);
            return null;
        }
    }

    /**
     * Снять повисшую отметку: только если она с этим токеном И поколение
     * то же, что было при проверке (атомарно, Lua). Токен у всех пересчётов
     * ключа один (id задачи `:force`), поэтому без поколения новое
     * «Пересчитать», успевшее между проверкой и снятием, потеряло бы свою
     * отметку.
     */
    async releaseStale(
        at: ReportRecountKey,
        token: string,
        generation: string | null,
    ): Promise<void> {
        await this.redisService
            .getClient()
            .eval(
                REPORT_RECOUNT_RELEASE_STALE_SCRIPT,
                2,
                this.markKey(at),
                this.generationKey(at),
                token,
                generation ?? '',
            )
            .catch((error: unknown) => this.warn(at, 'не снята', error));
    }

    async isMarked(at: ReportRecountKey): Promise<boolean> {
        try {
            const exists = await this.redisService
                .getClient()
                .exists(this.markKey(at));
            return exists === 1;
        } catch (error) {
            this.warn(at, 'не прочитана', error);
            return false;
        }
    }

    /**
     * Результат обычной задачи, начатой в `startedAt`, — уже не итоговый:
     * идёт пересчёт или нажатие было позже её начала.
     */
    async supersedes(
        at: ReportRecountKey,
        startedAt: number,
    ): Promise<boolean> {
        if (await this.isMarked(at)) return true;
        try {
            const generation = await this.redisService
                .getClient()
                .get(this.generationKey(at));
            return generation !== null && Number(generation) > startedAt;
        } catch (error) {
            this.warn(at, 'поколение не прочитано', error);
            return false;
        }
    }

    private warn(at: ReportRecountKey, what: string, error: unknown): void {
        this.logger.warn(
            `[${at.domain}] отметка пересчёта ${at.app} ${what} — ${messageOf(error)}`,
        );
    }

    private markKey(at: ReportRecountKey): string {
        return `${REPORT_RECOUNT_MARK_PREFIX}:${at.app}:${at.domain}:${at.resultKey}`;
    }

    private generationKey(at: ReportRecountKey): string {
        return `${REPORT_RECOUNT_GENERATION_PREFIX}:${at.app}:${at.domain}:${at.resultKey}`;
    }
}
