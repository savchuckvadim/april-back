import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import { RedisService } from '@/core/redis/redis.service';
import { marketplace_installs } from 'generated/prisma';
import {
    ActiveInstall,
    FindActiveInstallQuery,
    MarketplaceAuthRepository,
} from '../persistence/marketplace-auth.repository';
import {
    MarketplaceTokenError,
    MarketplaceTokenErrorCode,
} from '../domain/marketplace-token.errors';
import { MarketplaceAppSecretsResolver } from './marketplace-app-secrets.resolver';
import { REFRESH_LOCK_STATE, acquireRefreshLock } from './refresh-lock';
import {
    BitrixOAuthTokenResponse,
    extractOAuthErrorBody,
    refreshErrorFromResponse,
} from './oauth-error-body.util';

/**
 * Валидный access_token установки (локальное приложение или Маркет) с
 * автоматическим refresh через oauth.bitrix24.tech. Нужен всем операциям,
 * происходящим ПОЗЖЕ установки: access живёт 1 час, refresh — 180 дней (и
 * обновляется при каждом открытии приложения пользователем — /app
 * перезаписывает токены). Чьими ключами обновлять — решает
 * MarketplaceAppSecretsResolver (свои ключи портала).
 *
 * Один refresh на установку для всех процессов и узлов (одноразовость старого
 * refresh_token Битрикс не документирует — второй refresh тем же ключом может
 * получить invalid_grant или испортить сохранённую пару):
 *  - Redis-лок (refresh-lock.ts); взявший лок перечитывает БД — вдруг токен
 *    уже обновил предыдущий владелец лока;
 *  - остальные ждут свежего expires_at в БД (poll);
 *  - Redis недоступен — живой токен отдаём как есть, без refresh;
 *  - пара записывается, только если в БД всё ещё тот refresh_token, которым
 *    обновляли (иначе её уже сменили — открытие приложения или другой процесс).
 */

/** Обновляем, если жить осталось меньше 5 минут */
const TOKEN_MIN_TTL_MS = 5 * 60 * 1000;
/** TTL лока refresh (защита от зависшего потока) */
const LOCK_TTL_MS = 30 * 1000;
/** Таймаут запроса к OAuth — заметно меньше TTL лока, чтобы лок не истёк посреди refresh */
const OAUTH_TIMEOUT_MS = 10 * 1000;
/** Ожидание чужого refresh: шаг и максимум */
const POLL_INTERVAL_MS = 500;
const POLL_TIMEOUT_MS = 10 * 1000;
/** Кэш «есть активная установка» (для PBXService.init на каждый вызов) */
const HAS_INSTALL_CACHE_TTL_S = 60;

const DEFAULT_OAUTH_URL = 'https://oauth.bitrix24.tech/oauth/token/';

@Injectable()
export class MarketplaceTokenService {
    private readonly logger = new Logger(MarketplaceTokenService.name);

    constructor(
        private readonly repository: MarketplaceAuthRepository,
        private readonly redisService: RedisService,
        private readonly http: HttpService,
        private readonly configService: ConfigService,
        private readonly secrets: MarketplaceAppSecretsResolver,
    ) {}

    /**
     * Валидный access_token: свежий — из БД, протухающий — через refresh.
     * Ошибки — типизированные MarketplaceTokenError (см. коды).
     */
    async getFreshAccessToken(query: FindActiveInstallQuery): Promise<string> {
        const install = await this.findInstallOrThrow(query);
        return (
            this.aliveAccessToken(install, TOKEN_MIN_TTL_MS) ??
            this.refreshWithLock(install)
        );
    }

    /**
     * Обновить токен сейчас, даже если он свежий, — проверка ключей
     * приложения («ключи подходят?») сразу после их внесения.
     * @throws MarketplaceTokenError (APP_KEYS_MISSING, APP_KEYS_INVALID, …)
     */
    async forceRefresh(query: FindActiveInstallQuery): Promise<void> {
        await this.refreshWithLock(await this.findInstallOrThrow(query), true);
    }

    /**
     * Есть ли активная установка по домену (детект для PBXService.init).
     * Кэш в Redis — init зовётся десятки раз за прогон.
     */
    async hasActiveInstall(domain: string): Promise<boolean> {
        const cacheKey = `mp:install:active:${domain}`;
        const redis = this.redisService.getClient();
        try {
            const cached = await redis.get(cacheKey);
            if (cached !== null) {
                return cached === '1';
            }
        } catch {
            // Redis недоступен — идём в БД
        }
        const install = await this.repository.findActiveInstall({ domain });
        const has = install !== null;
        try {
            await redis.set(
                cacheKey,
                has ? '1' : '0',
                'EX',
                HAS_INSTALL_CACHE_TTL_S,
            );
        } catch {
            // кэш — best-effort
        }
        return has;
    }

    private async findInstallOrThrow(
        query: FindActiveInstallQuery,
    ): Promise<ActiveInstall> {
        const install = await this.repository.findActiveInstall(query);
        if (!install) {
            throw new MarketplaceTokenError(
                MarketplaceTokenErrorCode.NO_INSTALL,
                `Активная установка приложения не найдена (${query.memberId ?? query.domain ?? '-'})`,
            );
        }
        return install;
    }

    /** access_token, если жить ему осталось больше minTtlMs; иначе null */
    private aliveAccessToken(
        install: marketplace_installs,
        minTtlMs: number,
    ): string | null {
        if (
            install.expires_at === null ||
            install.expires_at.getTime() - Date.now() <= minTtlMs
        ) {
            return null;
        }
        return this.repository.getDecryptedTokens(install).accessToken;
    }

    /** force — обновить даже свежий токен (forceRefresh: проверка ключей) */
    private async refreshWithLock(
        install: ActiveInstall,
        force = false,
    ): Promise<string> {
        const lock = await acquireRefreshLock(
            this.redisService.getClient(),
            `mp:token:refresh:${install.id}`,
            LOCK_TTL_MS,
        );
        if (lock.state === REFRESH_LOCK_STATE.BUSY) {
            return this.waitForConcurrentRefresh(install);
        }
        if (lock.state === REFRESH_LOCK_STATE.UNAVAILABLE) {
            // Без лока процессы и узлы обновили бы токен разом. Пока он жив —
            // отдаём его, обновим, когда Redis вернётся (смена главного — секунды)
            const alive = force ? null : this.aliveAccessToken(install, 0);
            if (alive) {
                return alive;
            }
            this.logger.warn(
                `Redis недоступен, токен истёк — обновляю без лока (install=${install.id})`,
            );
            return this.refresh(install);
        }
        try {
            // Пока брали лок, токен мог обновить его прежний владелец — перечитываем
            const current = await this.reread(install);
            const fresh = force
                ? null
                : this.aliveAccessToken(current, TOKEN_MIN_TTL_MS);
            return fresh ?? (await this.refresh(current));
        } finally {
            await lock.release();
        }
    }

    private async reread(install: ActiveInstall): Promise<ActiveInstall> {
        const current = await this.repository.findInstallById(install.id);
        return current ? { ...current, portals: install.portals } : install;
    }

    /** Лок занят: ждём, пока конкурентный поток обновит токены в БД */
    private async waitForConcurrentRefresh(
        install: ActiveInstall,
    ): Promise<string> {
        const deadline = Date.now() + POLL_TIMEOUT_MS;
        while (Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, POLL_INTERVAL_MS));
            const current = await this.repository.findInstallById(install.id);
            const accessToken = current
                ? this.aliveAccessToken(current, TOKEN_MIN_TTL_MS)
                : null;
            if (accessToken) {
                return accessToken;
            }
        }
        throw new MarketplaceTokenError(
            MarketplaceTokenErrorCode.OAUTH_UNAVAILABLE,
            `Конкурентный refresh не завершился за ${POLL_TIMEOUT_MS} мс (install=${install.id})`,
        );
    }

    private async refresh(install: ActiveInstall): Promise<string> {
        const { refreshToken } = this.repository.getDecryptedTokens(install);
        if (!refreshToken) {
            throw new MarketplaceTokenError(
                MarketplaceTokenErrorCode.NO_REFRESH_TOKEN,
                `refresh_token отсутствует (install=${install.id})`,
            );
        }

        // Креды берутся ПО ПОРТАЛУ установки: у локальных приложений они
        // свои на каждом портале (member_id приоритетнее домена — домен
        // могли переименовать уже после внесения кред клиентом).
        const { secrets, code: secretsCode } = await this.secrets.resolve({
            memberId: install.portals.member_id,
            domain: install.portals.domain,
        });
        const oauthUrl =
            this.configService.get<string>('MARKETPLACE_OAUTH_URL') ??
            DEFAULT_OAUTH_URL;

        let data: BitrixOAuthTokenResponse;
        try {
            const response = await firstValueFrom(
                this.http.get<BitrixOAuthTokenResponse>(oauthUrl, {
                    timeout: OAUTH_TIMEOUT_MS,
                    params: {
                        grant_type: 'refresh_token',
                        client_id: secrets.clientId,
                        client_secret: secrets.clientSecret,
                        refresh_token: refreshToken,
                    },
                }),
            );
            data = response.data;
        } catch (error) {
            // 4xx от oauth-сервера тоже прилетает сюда (axios throw) —
            // тело с error=invalid_grant достаём из ответа
            data = extractOAuthErrorBody(error);
        }

        const { access_token, refresh_token, expires_in } = data;
        if (!access_token || !refresh_token || !expires_in) {
            return this.failRefresh(install, data, secretsCode);
        }

        const saved = await this.repository.saveRefreshedTokens(
            install.id,
            {
                accessToken: access_token,
                refreshToken: refresh_token,
                expiresAt: new Date(Date.now() + expires_in * 1000),
            },
            install.refresh_token,
        );
        if (!saved) {
            // В БД уже другая пара (открытие приложения или другой процесс) — её не
            // затираем; этот запрос работает с только что полученным токеном
            this.logger.warn(
                `Токены установки ${install.id} сменились во время refresh — сохранённую пару не трогаю`,
            );
        }
        await this.repository.logTokenEvent({
            memberId: install.portals.member_id ?? undefined,
            domain: install.portals.domain ?? undefined,
            status: 'processed',
        });
        this.logger.log(
            `Token refreshed: install=${install.id} domain=${install.portals.domain ?? '-'} secrets=${secretsCode}`,
        );
        return access_token;
    }

    /** Журнал + типизированная ошибка: чужие ключи ≠ протухший refresh ≠ сеть. */
    private async failRefresh(
        install: ActiveInstall,
        data: BitrixOAuthTokenResponse,
        secretsCode: string,
    ): Promise<never> {
        const detail = data.error
            ? `${data.error}: ${data.error_description ?? ''}`
            : 'пустой ответ OAuth';
        await this.repository.logTokenEvent({
            memberId: install.portals.member_id ?? undefined,
            domain: install.portals.domain ?? undefined,
            status: 'error',
            errorDetail: `${detail} (креды: ${secretsCode})`,
        });
        this.logger.warn(
            `Token refresh failed: install=${install.id} secrets=${secretsCode} ${detail}`,
        );
        throw refreshErrorFromResponse(data.error, detail);
    }
}
