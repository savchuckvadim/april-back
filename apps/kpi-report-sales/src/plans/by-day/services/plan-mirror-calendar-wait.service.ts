import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@/core/redis/redis.service';
import {
    PLAN_DAYS_LOG_TAG,
    PLAN_MIRROR_CALENDAR_SINCE_TTL_SECONDS,
    planMirrorCalendarSinceKey,
} from '../constants/plan-days.const';

/**
 * Окно закрыть — только если в ключе всё ещё прочитанный момент (атомарно,
 * «сравнить и удалить»): KEYS[1] — ключ, ARGV[1] — прочитанный момент;
 * 1 — ключ удалён, 0 — в ключе иное или его нет.
 */
const CLOSE_LUA =
    "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/**
 * Момент из ключа — только записанный здесь (`toISOString`); иное (ключ
 * удалён между записью и чтением, в нём не такая дата) — null.
 */
const parseStamp = (raw: string | null): Date | null => {
    if (raw === null) return null;
    const time = Date.parse(raw);
    if (!Number.isFinite(time)) return null;
    const stamp = new Date(time);
    return stamp.toISOString() === raw ? stamp : null;
};

/**
 * Окно ожидания календаря зеркала планов: момент первого отказа календаря
 * (календарь РФ только запасной или график портала временно не читается)
 * хранится в Redis по порталу, а не в данных задачи, — общий для всех задач
 * зеркала портала. Отсрочка сливается с ждущей задачей того же круга, а
 * момент от этого не теряется; сколько бы правок ни пришло за время сбоя,
 * тревога — одна за окно 6 часов.
 *
 * Первый отказ ставит момент (`SET NX` с TTL), следующие его читают.
 * Тревога закрывает окно (удаляет ключ) — только у воркера, который застал
 * в ключе прочитанный момент (второй тревоги за то же окно нет). Следующий
 * отказ открывает новое окно — снова полные 6 часов 15-минутных отсрочек:
 * календарь, вернувшийся вскоре после этого отказа, подхватит ближайшая.
 * Успешная запись зеркала тоже удаляет ключ. Сбой Redis — момент «сейчас»
 * (задача отложится, тревоги нет) и warn; задача не падает. Без
 * bitrix-состояния.
 */
@Injectable()
export class PlanMirrorCalendarWaitService {
    private readonly logger = new Logger(PlanMirrorCalendarWaitService.name);

    constructor(private readonly redisService: RedisService) {}

    /** С какого момента портал ждёт календарь; первый отказ — `now`. */
    async since(domain: string, now: Date): Promise<Date> {
        const key = planMirrorCalendarSinceKey(domain);
        const stamp = now.toISOString();
        try {
            const client = this.redisService.getClient();
            await client.set(
                key,
                stamp,
                'EX',
                PLAN_MIRROR_CALENDAR_SINCE_TTL_SECONDS,
                'NX',
            );
            const stored = parseStamp(await client.get(key));
            if (stored) return stored;
            // Ключ удалён между записью и чтением или в нём не наш момент.
            await client.set(
                key,
                stamp,
                'EX',
                PLAN_MIRROR_CALENDAR_SINCE_TTL_SECONDS,
            );
            return now;
        } catch (error) {
            this.warn(
                domain,
                'не прочитан — окно ожидания считается с этого отказа',
                error,
            );
            return now;
        }
    }

    /**
     * Тревога за окно: окно закрывается — ключ удаляется, если в нём ещё
     * `since`. true — окно закрыл этот воркер, тревога за ним; false — окно
     * уже закрыл другой воркер (и следующий отказ, возможно, открыл новое —
     * его не трогаем) или ключ удалён (зеркало записано), либо Redis
     * недоступен (warn) — тревоги нет, задача откладывается.
     */
    async closeAfterAlert(domain: string, since: Date): Promise<boolean> {
        try {
            const result = await this.redisService
                .getClient()
                .eval(
                    CLOSE_LUA,
                    1,
                    planMirrorCalendarSinceKey(domain),
                    since.toISOString(),
                );
            return result === 1;
        } catch (error) {
            this.warn(
                domain,
                'не стёрт — окно не закрыто, тревога отложена',
                error,
            );
            return false;
        }
    }

    /** Зеркало записано — окно закрыто; сбой Redis — warn (ключ истечёт). */
    async clear(domain: string): Promise<void> {
        try {
            await this.redisService
                .getClient()
                .del(planMirrorCalendarSinceKey(domain));
        } catch (error) {
            this.warn(domain, 'не удалён — истечёт сам', error);
        }
    }

    private warn(domain: string, outcome: string, error: unknown): void {
        this.logger.warn(
            `${PLAN_DAYS_LOG_TAG} ${domain}: момент первого отказа календаря зеркала ${outcome} (Redis: ${messageOf(error)})`,
        );
    }
}
