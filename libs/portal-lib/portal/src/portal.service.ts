import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from 'src/core/redis/redis.service';
import { IPortal } from './interfaces/portal.interface';
import { Redis } from 'ioredis';
import { APIOnlineClient } from '@lib/online';
import { TimedCache } from '@lib/shared';

@Injectable()
export class PortalService {
    private readonly logger = new Logger(PortalService.name);
    private readonly CACHE_TTL = 36000;
    /** Минимальный интервал между принудительными обновлениями слепка. */
    private static readonly REFRESH_COOLDOWN_SEC = 300;
    /** Сколько сырой слепок живёт в памяти процесса. */
    private static readonly RAW_PORTAL_TTL_MS = 30_000;
    private readonly redis: Redis;
    private readonly rawPortalCache = new TimedCache<string>(
        PortalService.RAW_PORTAL_TTL_MS,
    );

    constructor(
        private readonly redisService: RedisService,
        private readonly apiOnlineClient: APIOnlineClient,
    ) {
        this.logger.log('PortalService initialized');
        this.redis = this.redisService.getClient();
    }

    /**
     * Слепок портала: память процесса → Redis → online-API.
     *
     * Вебхук портала в лог НЕ пишется. Раньше он печатался открытым текстом
     * на каждое чтение слепка — то есть на каждый init, десятки раз на одно
     * открытие сделки, и уезжал в общие логи (разбор 05.10.2026).
     *
     * Сырой JSON слепка (около мегабайта) держится в памяти процесса
     * полминуты: без этого он тянулся из Redis на каждый init. Разбирается
     * JSON на каждый вызов заново — вызывающий получает СВОЙ объект и может
     * его менять, не задевая остальных.
     */
    async getPortalByDomain(domain: string): Promise<IPortal> {
        const cacheKey = `portal_${domain}`;
        const cached = await this.rawPortalCache.get(domain, async () => {
            const raw = await this.redis.get(cacheKey);
            return raw ?? undefined;
        });

        if (cached) {
            return JSON.parse(cached) as IPortal;
        }

        this.logger.log(
            `Слепок портала ${domain} не найден в кэше — запрашиваем online-API`,
        );
        return this.loadAndCache(domain);
    }

    /** Запрос слепка в online-API; удачный ответ заменяет запись в Redis. */
    private async loadAndCache(domain: string): Promise<IPortal> {
        const response = await this.apiOnlineClient.request(
            'post',
            'getportal',
            { domain },
            'portal',
        );
        if (response.resultCode === 0) {
            const portal = response.data as IPortal;
            await this.redis.set(
                `portal_${domain}`,
                JSON.stringify(portal),
                'EX',
                this.CACHE_TTL,
            );
            return portal;
        }
        this.logger.error(`Error getting portal: ${response.message}`);
        throw new Error(response.message);
    }

    /**
     * Забыть слепок портала в памяти ЭТОГО процесса (без запроса и без
     * кулдауна). Нужен после установки полей: Redis-кэш установщик уже
     * сбросил, а полуминутная копия в памяти отдала бы прежнюю модель.
     */
    forgetLocal(domain: string): void {
        this.rawPortalCache.delete(domain);
    }

    /**
     * Принудительно перечитывает слепок портала из online-API мимо кэша.
     * Прежний слепок остаётся в Redis, пока не пришёл новый: сбой online-API
     * не должен оставлять портал без карты.
     *
     * Зачем: слепок живёт 10 часов, а pbx-сущности (поля, стадии) ставят на
     * портал в любой момент. До истечения TTL приложения считают их
     * «неустановленными» и молча теряют записи. Потребитель, обнаруживший
     * заведомо неполный слепок, зовёт этот метод.
     *
     * Кулдаун: не чаще раза в REFRESH_COOLDOWN_SEC на домен — иначе портал
     * без установленных полей дёргал бы внешний API на каждой операции.
     * Кулдаун активен — возвращаем то, что есть (без запроса).
     */
    async refreshByDomain(domain: string): Promise<IPortal> {
        const cooldownKey = `portal_refresh_${domain}`;
        const fresh = await this.redis.set(
            cooldownKey,
            '1',
            'EX',
            PortalService.REFRESH_COOLDOWN_SEC,
            'NX',
        );
        if (fresh === null) {
            this.logger.log(
                `Обновление слепка ${domain} пропущено — кулдаун ещё активен`,
            );
            return this.getPortalByDomain(domain);
        }

        this.logger.log(`Принудительное обновление слепка портала ${domain}`);
        const portal = await this.loadAndCache(domain);
        // Копию в памяти убираем после записи: пока шёл запрос, её мог
        // заполнить прежний слепок.
        this.rawPortalCache.delete(domain);
        return portal;
    }
}
