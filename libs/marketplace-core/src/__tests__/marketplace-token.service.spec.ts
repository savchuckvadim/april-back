import { of, throwError } from 'rxjs';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { AxiosError, AxiosHeaders, AxiosResponse } from 'axios';
import { RedisService } from '@/core/redis/redis.service';
import { MarketplaceTokenService } from '../refresh/marketplace-token.service';
import {
    MARKETPLACE_SHARED_APP_ENV,
    MarketplaceAppSecretsResolver,
} from '../refresh/marketplace-app-secrets.resolver';
import {
    ActiveInstall,
    MarketplaceAuthRepository,
} from '../persistence/marketplace-auth.repository';
import {
    MarketplaceTokenError,
    MarketplaceTokenErrorCode,
} from '../domain/marketplace-token.errors';

type RepoMock = jest.Mocked<
    Pick<
        MarketplaceAuthRepository,
        | 'findActiveInstall'
        | 'findInstallById'
        | 'getDecryptedTokens'
        | 'saveRefreshedTokens'
        | 'findAppSecrets'
        | 'logTokenEvent'
    >
>;

interface RedisClientMock {
    get: jest.Mock;
    set: jest.Mock;
    del: jest.Mock;
    eval: jest.Mock;
}

const makeInstall = (expiresInMs: number): ActiveInstall =>
    ({
        id: 'install-uuid',
        expires_at: new Date(Date.now() + expiresInMs),
        access_token: 'enc-access',
        refresh_token: 'enc-refresh',
        uninstalled_at: null,
        portals: {
            id: BigInt(1),
            domain: 'april-dev.bitrix24.ru',
            member_id: 'member-1',
        },
    }) as unknown as ActiveInstall;

const axiosResponse = (data: unknown): AxiosResponse => ({
    data,
    status: 200,
    statusText: 'OK',
    headers: {},
    config: { headers: new AxiosHeaders() },
});

describe('MarketplaceTokenService (refresh токенов маркетплейса)', () => {
    let service: MarketplaceTokenService;
    let repo: RepoMock;
    let redisClient: RedisClientMock;
    let httpGet: jest.Mock;

    beforeEach(() => {
        repo = {
            findActiveInstall: jest.fn(),
            findInstallById: jest.fn(),
            getDecryptedTokens: jest.fn().mockReturnValue({
                accessToken: 'access-plain',
                refreshToken: 'refresh-plain',
            }),
            saveRefreshedTokens: jest.fn().mockResolvedValue(true),
            // По умолчанию строки в bitrix_app_secrets нет → env-фолбэк
            findAppSecrets: jest.fn().mockResolvedValue(null),
            logTokenEvent: jest.fn().mockResolvedValue(undefined),
        };
        // После взятия лока сервис перечитывает установку — по умолчанию в БД та же,
        // что вернул findActiveInstall
        repo.findInstallById.mockImplementation(() => {
            const calls = repo.findActiveInstall.mock.results;
            return calls.length > 0
                ? (calls[calls.length - 1]
                      .value as Promise<ActiveInstall | null>)
                : Promise.resolve(null);
        });
        redisClient = {
            get: jest.fn().mockResolvedValue(null),
            set: jest.fn().mockResolvedValue('OK'),
            del: jest.fn().mockResolvedValue(1),
            eval: jest.fn().mockResolvedValue(1),
        };
        httpGet = jest.fn();

        // Сценарии ниже написаны для режима Маркета (общая пара + env);
        // режим «только свои ключи» — отдельный describe в конце.
        const configService = {
            get: jest.fn((key: string) => {
                if (key === 'MARKETPLACE_CLIENT_ID') return 'app.client.id';
                if (key === 'MARKETPLACE_CLIENT_SECRET') return 'secret';
                if (key === MARKETPLACE_SHARED_APP_ENV) return 'true';
                return undefined;
            }),
        } as unknown as ConfigService;

        service = makeService(configService);
    });

    function makeService(config: ConfigService): MarketplaceTokenService {
        const repository = repo as unknown as MarketplaceAuthRepository;
        return new MarketplaceTokenService(
            repository,
            { getClient: () => redisClient } as unknown as RedisService,
            { get: httpGet } as unknown as HttpService,
            config,
            new MarketplaceAppSecretsResolver(repository, config),
        );
    }

    it('свежий токен (>5 мин до истечения) — отдаётся без refresh', async () => {
        repo.findActiveInstall.mockResolvedValue(makeInstall(60 * 60 * 1000));

        const token = await service.getFreshAccessToken({
            memberId: 'member-1',
        });

        expect(token).toBe('access-plain');
        expect(httpGet).not.toHaveBeenCalled();
        expect(repo.saveRefreshedTokens).not.toHaveBeenCalled();
    });

    it('протухающий токен — refresh через oauth, сохранение новой пары', async () => {
        repo.findActiveInstall.mockResolvedValue(makeInstall(60 * 1000));
        httpGet.mockReturnValue(
            of(
                axiosResponse({
                    access_token: 'new-access',
                    refresh_token: 'new-refresh',
                    expires_in: 3600,
                }),
            ),
        );

        const token = await service.getFreshAccessToken({
            memberId: 'member-1',
        });

        expect(token).toBe('new-access');
        // пара пишется только поверх того refresh_token, которым обновляли
        expect(repo.saveRefreshedTokens).toHaveBeenCalledWith(
            'install-uuid',
            expect.objectContaining({
                accessToken: 'new-access',
                refreshToken: 'new-refresh',
            }),
            'enc-refresh',
        );
        expect(repo.logTokenEvent).toHaveBeenCalledWith(
            expect.objectContaining({ status: 'processed' }),
        );
        // лок взят со своим значением и снят только им (не чужой лок)
        expect(redisClient.set).toHaveBeenCalledWith(
            'mp:token:refresh:install-uuid',
            expect.any(String),
            'PX',
            expect.any(Number),
            'NX',
        );
        const [, lockValue] = redisClient.set.mock.calls[0] as [string, string];
        expect(redisClient.eval).toHaveBeenCalledWith(
            expect.stringContaining("redis.call('get', KEYS[1]) == ARGV[1]"),
            1,
            'mp:token:refresh:install-uuid',
            lockValue,
        );
        expect(redisClient.del).not.toHaveBeenCalled();
    });

    describe('один refresh на установку для всех процессов и узлов', () => {
        const okNewPair = (): void => {
            httpGet.mockReturnValue(
                of(
                    axiosResponse({
                        access_token: 'new-access',
                        refresh_token: 'new-refresh',
                        expires_in: 3600,
                    }),
                ),
            );
        };

        it('лок взят, но токен уже обновил прежний владелец лока — второго refresh нет', async () => {
            repo.findActiveInstall.mockResolvedValue(makeInstall(60 * 1000));
            // пока брали лок, другой процесс обновил: в БД свежая запись
            repo.findInstallById.mockResolvedValue(makeInstall(3600 * 1000));

            const token = await service.getFreshAccessToken({
                memberId: 'member-1',
            });

            expect(token).toBe('access-plain');
            expect(httpGet).not.toHaveBeenCalled();
            expect(redisClient.eval).toHaveBeenCalled(); // лок снят
        });

        it('Redis недоступен, токен ещё жив — отдаём его без refresh (смена главного Redis — секунды)', async () => {
            repo.findActiveInstall.mockResolvedValue(
                makeInstall(2 * 60 * 1000),
            );
            redisClient.set.mockRejectedValue(new Error('READONLY'));

            const token = await service.getFreshAccessToken({
                memberId: 'member-1',
            });

            expect(token).toBe('access-plain');
            expect(httpGet).not.toHaveBeenCalled();
        });

        it('Redis недоступен и токен истёк — обновляем без лока', async () => {
            repo.findActiveInstall.mockResolvedValue(makeInstall(-1000));
            redisClient.set.mockRejectedValue(new Error('ECONNREFUSED'));
            okNewPair();

            const token = await service.getFreshAccessToken({
                memberId: 'member-1',
            });

            expect(token).toBe('new-access');
            expect(redisClient.eval).not.toHaveBeenCalled();
        });

        it('пару уже сменили во время refresh (открытие приложения) — не затираем, отдаём полученный токен', async () => {
            repo.findActiveInstall.mockResolvedValue(makeInstall(60 * 1000));
            repo.saveRefreshedTokens.mockResolvedValue(false);
            okNewPair();

            const token = await service.getFreshAccessToken({
                memberId: 'member-1',
            });

            expect(token).toBe('new-access');
            expect(repo.saveRefreshedTokens).toHaveBeenCalledTimes(1);
        });

        it('запрос к OAuth — с таймаутом меньше TTL лока, чтобы лок не истёк посреди refresh', async () => {
            repo.findActiveInstall.mockResolvedValue(makeInstall(60 * 1000));
            okNewPair();

            await service.getFreshAccessToken({ memberId: 'member-1' });

            const [, requestConfig] = httpGet.mock.calls[0] as [
                string,
                { timeout: number },
            ];
            const [, , , lockTtl] = redisClient.set.mock.calls[0] as [
                string,
                string,
                string,
                number,
            ];
            expect(requestConfig.timeout).toBeGreaterThan(0);
            expect(requestConfig.timeout).toBeLessThan(lockTtl);
        });

        it('refresh упал — лок всё равно снимается', async () => {
            repo.findActiveInstall.mockResolvedValue(makeInstall(0));
            httpGet.mockReturnValue(
                throwError(() => new AxiosError('ECONNREFUSED')),
            );

            await expect(
                service.getFreshAccessToken({ memberId: 'member-1' }),
            ).rejects.toMatchObject({
                code: MarketplaceTokenErrorCode.OAUTH_UNAVAILABLE,
            });
            expect(redisClient.eval).toHaveBeenCalled();
        });
    });

    it('нет активной установки → NO_INSTALL', async () => {
        repo.findActiveInstall.mockResolvedValue(null);

        await expect(
            service.getFreshAccessToken({ memberId: 'ghost' }),
        ).rejects.toMatchObject({
            code: MarketplaceTokenErrorCode.NO_INSTALL,
        });
    });

    it('invalid_grant (приложение давно не открывали) → REFRESH_INVALID + журнал', async () => {
        repo.findActiveInstall.mockResolvedValue(makeInstall(0));
        httpGet.mockReturnValue(
            of(
                axiosResponse({
                    error: 'invalid_grant',
                    error_description: 'refresh token expired',
                }),
            ),
        );

        await expect(
            service.getFreshAccessToken({ memberId: 'member-1' }),
        ).rejects.toMatchObject({
            code: MarketplaceTokenErrorCode.REFRESH_INVALID,
        });
        expect(repo.logTokenEvent).toHaveBeenCalledWith(
            expect.objectContaining({ status: 'error' }),
        );
    });

    it('сетевая ошибка OAuth → OAUTH_UNAVAILABLE', async () => {
        repo.findActiveInstall.mockResolvedValue(makeInstall(0));
        httpGet.mockReturnValue(
            throwError(() => new AxiosError('ECONNREFUSED')),
        );

        await expect(
            service.getFreshAccessToken({ memberId: 'member-1' }),
        ).rejects.toMatchObject({
            code: MarketplaceTokenErrorCode.OAUTH_UNAVAILABLE,
        });
    });

    it('нет refresh_token в установке → NO_REFRESH_TOKEN', async () => {
        repo.findActiveInstall.mockResolvedValue(makeInstall(0));
        repo.getDecryptedTokens.mockReturnValue({
            accessToken: null,
            refreshToken: null,
        });

        await expect(
            service.getFreshAccessToken({ memberId: 'member-1' }),
        ).rejects.toMatchObject({
            code: MarketplaceTokenErrorCode.NO_REFRESH_TOKEN,
        });
    });

    it('лок занят конкурентом → ожидание и выдача обновлённого из БД', async () => {
        repo.findActiveInstall.mockResolvedValue(makeInstall(0));
        redisClient.set.mockResolvedValue(null); // лок не взят
        // конкурент успел обновить: в БД свежая запись
        repo.findInstallById.mockResolvedValue(makeInstall(3600 * 1000));
        repo.getDecryptedTokens.mockReturnValue({
            accessToken: 'concurrent-access',
            refreshToken: 'refresh-plain',
        });

        const token = await service.getFreshAccessToken({
            memberId: 'member-1',
        });

        expect(token).toBe('concurrent-access');
        expect(httpGet).not.toHaveBeenCalled();
    }, 10000);

    /** Параметры OAuth-запроса N-го вызова http.get */
    const oauthParams = (call = 0): Record<string, string> => {
        const [, requestConfig] = httpGet.mock.calls[call] as [
            string,
            { params: Record<string, string> },
        ];
        return requestConfig.params;
    };

    const okRefresh = (): void => {
        httpGet.mockReturnValue(
            of(
                axiosResponse({
                    access_token: 'new-access',
                    refresh_token: 'new-refresh',
                    expires_in: 3600,
                }),
            ),
        );
    };

    describe('резолв OAuth-кред (тиражное vs локальные приложения)', () => {
        it('тиражный портал: локальных кред нет → фолбэк на garant_manager', async () => {
            repo.findActiveInstall.mockResolvedValue(makeInstall(0));
            // строки локального приложения отсутствуют, тиражная — есть
            repo.findAppSecrets.mockImplementation((code: string) =>
                Promise.resolve(
                    code === 'garant_manager'
                        ? {
                              clientId: 'db.client.id',
                              clientSecret: 'db-secret',
                          }
                        : null,
                ),
            );
            okRefresh();

            await service.getFreshAccessToken({ memberId: 'member-1' });

            // порядок кандидатов: member_id → домен → тиражные
            expect(repo.findAppSecrets.mock.calls.map(c => c[0])).toEqual([
                'garant_local:mid:member-1',
                'garant_local:april-dev.bitrix24.ru',
                'garant_manager',
            ]);
            expect(oauthParams().client_id).toBe('db.client.id');
            expect(oauthParams().client_secret).toBe('db-secret');
        });

        it('локальное приложение: креды по member_id, тиражные НЕ запрашиваются', async () => {
            repo.findActiveInstall.mockResolvedValue(makeInstall(0));
            repo.findAppSecrets.mockImplementation((code: string) =>
                Promise.resolve(
                    code === 'garant_local:mid:member-1'
                        ? {
                              clientId: 'local.client.id',
                              clientSecret: 'local-secret',
                          }
                        : null,
                ),
            );
            okRefresh();

            await service.getFreshAccessToken({ memberId: 'member-1' });

            expect(oauthParams().client_id).toBe('local.client.id');
            expect(repo.findAppSecrets).not.toHaveBeenCalledWith(
                'garant_manager',
            );
        });

        it('креды заведены клиентом ДО установки — находятся по домену', async () => {
            repo.findActiveInstall.mockResolvedValue(makeInstall(0));
            repo.findAppSecrets.mockImplementation((code: string) =>
                Promise.resolve(
                    code === 'garant_local:april-dev.bitrix24.ru'
                        ? {
                              clientId: 'by.domain.id',
                              clientSecret: 'by-domain-secret',
                          }
                        : null,
                ),
            );
            okRefresh();

            await service.getFreshAccessToken({ memberId: 'member-1' });

            expect(oauthParams().client_id).toBe('by.domain.id');
        });

        it('ИЗОЛЯЦИЯ: второй портал не получает креды первого (кэш по коду)', async () => {
            repo.findAppSecrets.mockImplementation((code: string) =>
                Promise.resolve(
                    code === 'garant_local:mid:member-1'
                        ? { clientId: 'portal-A', clientSecret: 'secret-A' }
                        : code === 'garant_local:mid:member-2'
                          ? { clientId: 'portal-B', clientSecret: 'secret-B' }
                          : null,
                ),
            );
            okRefresh();

            repo.findActiveInstall.mockResolvedValue(makeInstall(0));
            await service.getFreshAccessToken({ memberId: 'member-1' });

            const installB = makeInstall(0);
            (installB.portals as { member_id: string }).member_id = 'member-2';
            (installB.portals as { domain: string }).domain =
                'romashka.bitrix24.ru';
            repo.findActiveInstall.mockResolvedValue(installB);
            await service.getFreshAccessToken({ memberId: 'member-2' });

            expect(oauthParams(0).client_id).toBe('portal-A');
            expect(oauthParams(1).client_id).toBe('portal-B');
        });

        it('кэш по коду: повторный refresh того же портала не бьёт в БД', async () => {
            repo.findActiveInstall.mockResolvedValue(makeInstall(0));
            repo.findAppSecrets.mockResolvedValue({
                clientId: 'local.client.id',
                clientSecret: 'local-secret',
            });
            okRefresh();

            await service.getFreshAccessToken({ memberId: 'member-1' });
            const callsAfterFirst = repo.findAppSecrets.mock.calls.length;
            await service.getFreshAccessToken({ memberId: 'member-1' });

            expect(repo.findAppSecrets.mock.calls.length).toBe(callsAfterFirst);
        });

        it('домен нормализуется: клиент ввёл его с протоколом и в верхнем регистре', async () => {
            const install = makeInstall(0);
            (install.portals as { domain: string }).domain =
                'https://April-Dev.bitrix24.ru/';
            (install.portals as { member_id: string | null }).member_id = null;
            repo.findActiveInstall.mockResolvedValue(install);
            repo.findAppSecrets.mockImplementation((code: string) =>
                Promise.resolve(
                    code === 'garant_local:april-dev.bitrix24.ru'
                        ? {
                              clientId: 'normalized.id',
                              clientSecret: 'normalized-secret',
                          }
                        : null,
                ),
            );
            okRefresh();

            await service.getFreshAccessToken({ domain: 'april-dev' });

            // без нормализации ключ был бы «garant_local:https://april-dev…/»
            // и креды, заведённые клиентом, просто не нашлись бы
            expect(oauthParams().client_id).toBe('normalized.id');
        });
    });

    it('режим Маркета: нет ни строки в БД, ни env-кред → OAUTH_UNAVAILABLE с понятным текстом', async () => {
        repo.findActiveInstall.mockResolvedValue(makeInstall(0));
        const sharedOnly = {
            get: jest.fn((key: string) =>
                key === MARKETPLACE_SHARED_APP_ENV ? 'true' : undefined,
            ),
        } as unknown as ConfigService;

        await expect(
            makeService(sharedOnly).getFreshAccessToken({
                memberId: 'member-1',
            }),
        ).rejects.toMatchObject({
            code: MarketplaceTokenErrorCode.OAUTH_UNAVAILABLE,
        });
        expect(httpGet).not.toHaveBeenCalled();
    });

    describe('только свои ключи портала (по умолчанию — Маркета в April нет)', () => {
        const localOnly = {
            get: jest.fn((key: string) =>
                key === 'MARKETPLACE_CLIENT_ID'
                    ? 'app.client.id'
                    : key === 'MARKETPLACE_CLIENT_SECRET'
                      ? 'secret'
                      : undefined,
            ),
        } as unknown as ConfigService;

        it('ключей нет → APP_KEYS_MISSING, общая пара и env не используются', async () => {
            repo.findActiveInstall.mockResolvedValue(makeInstall(0));
            repo.findAppSecrets.mockResolvedValue(null);

            await expect(
                makeService(localOnly).getFreshAccessToken({
                    memberId: 'member-1',
                }),
            ).rejects.toMatchObject({
                code: MarketplaceTokenErrorCode.APP_KEYS_MISSING,
            });
            expect(repo.findAppSecrets.mock.calls.map(c => c[0])).toEqual([
                'garant_local:mid:member-1',
                'garant_local:april-dev.bitrix24.ru',
            ]);
            expect(httpGet).not.toHaveBeenCalled();
        });

        it('wrong_client → APP_KEYS_INVALID (чужие ключи, а не «портал спал»)', async () => {
            repo.findActiveInstall.mockResolvedValue(makeInstall(0));
            repo.findAppSecrets.mockResolvedValue({
                clientId: 'local.x.1',
                clientSecret: 'wrong-secret',
            });
            httpGet.mockReturnValue(
                of(axiosResponse({ error: 'wrong_client' })),
            );

            await expect(
                makeService(localOnly).getFreshAccessToken({
                    memberId: 'member-1',
                }),
            ).rejects.toMatchObject({
                code: MarketplaceTokenErrorCode.APP_KEYS_INVALID,
            });
            expect(repo.logTokenEvent).toHaveBeenCalledWith(
                expect.objectContaining({ status: 'error' }),
            );
        });

        it('forceRefresh обновляет даже свежий токен (проверка ключей)', async () => {
            repo.findActiveInstall.mockResolvedValue(
                makeInstall(60 * 60 * 1000),
            );
            repo.findAppSecrets.mockResolvedValue({
                clientId: 'local.x.1',
                clientSecret: 'ok-secret',
            });
            okRefresh();

            await makeService(localOnly).forceRefresh({ memberId: 'member-1' });

            expect(httpGet).toHaveBeenCalledTimes(1);
            expect(repo.saveRefreshedTokens).toHaveBeenCalled();
        });
    });

    it('MarketplaceTokenError несёт код и русское сообщение', () => {
        const error = new MarketplaceTokenError(
            MarketplaceTokenErrorCode.REFRESH_INVALID,
            'тест',
        );
        expect(error.code).toBe(MarketplaceTokenErrorCode.REFRESH_INVALID);
        expect(error.name).toBe('MarketplaceTokenError');
    });

    describe('hasActiveInstall (детект для PBXService)', () => {
        it('кэш-хит: БД не трогается', async () => {
            redisClient.get.mockResolvedValue('1');
            const has = await service.hasActiveInstall('april-dev.bitrix24.ru');
            expect(has).toBe(true);
            expect(repo.findActiveInstall).not.toHaveBeenCalled();
        });

        it('кэш-мисс: БД + запись в кэш', async () => {
            redisClient.get.mockResolvedValue(null);
            repo.findActiveInstall.mockResolvedValue(makeInstall(1000));

            const has = await service.hasActiveInstall('april-dev.bitrix24.ru');

            expect(has).toBe(true);
            expect(redisClient.set).toHaveBeenCalledWith(
                'mp:install:active:april-dev.bitrix24.ru',
                '1',
                'EX',
                expect.any(Number),
            );
        });

        it('нет установки → false (кэшируется как 0)', async () => {
            redisClient.get.mockResolvedValue(null);
            repo.findActiveInstall.mockResolvedValue(null);

            const has = await service.hasActiveInstall('legacy.bitrix24.ru');

            expect(has).toBe(false);
            expect(redisClient.set).toHaveBeenCalledWith(
                'mp:install:active:legacy.bitrix24.ru',
                '0',
                'EX',
                expect.any(Number),
            );
        });
    });
});
