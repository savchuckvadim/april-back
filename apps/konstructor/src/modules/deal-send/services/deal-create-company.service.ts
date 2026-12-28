import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@lib/core/redis/redis.service';
import { describeDealSendError } from '../lib/deal-send-job.options';

/** Дольше всех попыток задания вместе с ожиданием Битрикса. */
const CREATING_TTL_SEC = 60 * 60;

export const dealCreateCompanyKey = (
    domain: string,
    companyId: number | string,
): string => `konstructor:deal-send:creating:${domain}:${companyId}`;

/** Чью сделку создаём и каким нажатием. */
export interface CompanyDealCreation {
    domain: string;
    /** Нет компании — искать общее создание не по чему. */
    companyId?: number | string | null;
    requestKey: string;
}

/**
 * Одна компания — одна создаваемая сделка.
 *
 * Пока Битрикс не ответил, открытой сделки у компании не видно, и «Создать
 * сделку» могут нажать снова: после обновления страницы, из соседней вкладки, с
 * другого компьютера. Ключ нажатия там новый, и защита по ключу не сработала
 * бы. Поэтому такое нажатие получает ключ создания, которое уже идёт, и
 * приходит к той же сделке; сборку и поля пишет последнее нажатие.
 *
 * Redis недоступен — нажатие остаётся со своим ключом.
 */
@Injectable()
export class DealCreateCompanyService {
    private readonly logger = new Logger(DealCreateCompanyService.name);

    constructor(private readonly redisService: RedisService) {}

    /** Ключ, которым создавать: свой или того создания, которое уже идёт. */
    async join(creation: CompanyDealCreation): Promise<string> {
        const { domain, companyId, requestKey } = creation;
        if (!companyId) return requestKey;
        const key = dealCreateCompanyKey(domain, companyId);
        try {
            const redis = this.redisService.getClient();
            const claimed = await redis.set(
                key,
                requestKey,
                'EX',
                CREATING_TTL_SEC,
                'NX',
            );
            const current = claimed === 'OK' ? null : await redis.get(key);
            if (!current || current === requestKey) return requestKey;
            this.logger.log(
                `${domain} компания ${companyId}: сделка уже создаётся, нажатие ${requestKey} присоединено к ${current}`,
            );
            return current;
        } catch (error) {
            this.warn(creation, error);
            return requestKey;
        }
    }

    /** Сделка появилась: дальше её видит проверка открытых сделок компании. */
    async release(creation: CompanyDealCreation): Promise<void> {
        const { domain, companyId } = creation;
        if (!companyId) return;
        try {
            await this.redisService
                .getClient()
                .del(dealCreateCompanyKey(domain, companyId));
        } catch (error) {
            this.warn(creation, error);
        }
    }

    private warn(
        { domain, companyId }: CompanyDealCreation,
        error: unknown,
    ): void {
        this.logger.warn(
            `${domain} компания ${companyId}: создание сделки не отмечено — ${describeDealSendError(error)}`,
        );
    }
}
