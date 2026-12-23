import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@/core/redis/redis.service';
import {
    KPI_TASK_STORE_SCHEDULE_MARK_PREFIX,
    KPI_TASK_STORE_SCHEDULE_MARK_TTL_MS,
} from '../constants/task-store.const';

export const kpiTaskStoreScheduleMarkKey = (domain: string): string =>
    `${KPI_TASK_STORE_SCHEDULE_MARK_PREFIX}:${domain}`;

/**
 * Метка последней дочитки ПО РАСПИСАНИЮ портала в Redis (момент ISO, живёт
 * двое суток): от неё расписание считает интервал. Пишет воркер, когда
 * дочитка по расписанию отработала (удачно, со сбоем или пропуском — всё
 * попытка), но не когда полоса или замок были заняты (тогда — следующий
 * тик). Дочитки на входе метку не трогают. Сбой Redis — не сбой: нет
 * метки — «пора», не записалась — предупреждение. @Injectable без
 * bitrix-состояния: только ключи Redis.
 */
@Injectable()
export class KpiTaskStoreScheduleMarkService {
    private readonly logger = new Logger(KpiTaskStoreScheduleMarkService.name);

    constructor(private readonly redisService: RedisService) {}

    /** Когда была последняя дочитка по расписанию; нет метки или Redis недоступен — null. */
    async lastScheduledDelta(domain: string): Promise<Date | null> {
        const value = await this.redisService
            .getClient()
            .get(kpiTaskStoreScheduleMarkKey(domain))
            .catch(() => null);
        if (!value) return null;
        const at = new Date(value);
        return Number.isNaN(at.getTime()) ? null : at;
    }

    /** Отметить дочитку по расписанию (попытка состоялась). */
    async markScheduledDelta(domain: string, at: Date): Promise<void> {
        await this.redisService
            .getClient()
            .set(
                kpiTaskStoreScheduleMarkKey(domain),
                at.toISOString(),
                'PX',
                KPI_TASK_STORE_SCHEDULE_MARK_TTL_MS,
            )
            .catch((error: Error) =>
                this.logger.warn(
                    `метка дочитки по расписанию ${domain} не записана: ${error.message}`,
                ),
            );
    }
}
