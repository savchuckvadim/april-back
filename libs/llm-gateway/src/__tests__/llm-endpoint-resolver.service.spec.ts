import { Logger } from '@nestjs/common';
import {
    CLOUDRU_DEFAULT_BASE_URL,
    CLOUDRU_DEFAULT_MODEL,
} from '@lib/ai-presets';
import { isVendorSettingKey } from '@lib/vendor-settings';
import {
    LLM_ENV_ENDPOINT_KEYS,
    LlmEndpointResolverService,
    endpointOf,
    envEndpointOf,
} from '../llm-endpoint-resolver.service';

const DOMAIN = 'test.bitrix24.ru';

const makeResolver = (
    values: Record<string, string> = {},
    keys: Record<string, string | null> = {},
    portalFound = true,
    /** Значения из админки (настройки вендора); env — запасной вариант, как в сервисе. */
    admin?: Record<string, string>,
) => {
    const portalStore = {
        getPortalByDomain: jest
            .fn()
            .mockResolvedValue(portalFound ? { id: 7 } : null),
    };
    const portalKeys = {
        get: jest.fn((_id: number, key: string) =>
            Promise.resolve(keys[key] ?? null),
        ),
    };
    const config = { get: (key: string) => values[key] };
    const read = (key: string): string | null =>
        admin?.[key] ?? values[key] ?? null;
    const settings = admin
        ? {
              get: (key: string) => Promise.resolve(read(key)),
              getMany: (list: readonly string[]) =>
                  Promise.resolve(
                      Object.fromEntries(list.map(key => [key, read(key)])),
                  ),
          }
        : undefined;
    return {
        resolver: new LlmEndpointResolverService(
            config as never,
            portalStore as never,
            portalKeys as never,
            settings,
        ),
        portalStore,
        portalKeys,
    };
};

describe('endpointOf', () => {
    it('нужны адрес и модель; ключ необязателен; хвостовые слэши снимаются', () => {
        expect(endpointOf('https://a/v1/', ' k ', 'm', 'env')).toEqual({
            baseUrl: 'https://a/v1',
            apiKey: 'k',
            model: 'm',
            source: 'env',
        });
        expect(
            endpointOf('https://a/v1', '', 'm', 'portal')?.apiKey,
        ).toBeNull();
        expect(endpointOf('', 'k', 'm', 'env')).toBeNull();
        expect(endpointOf('https://a', 'k', '  ', 'env')).toBeNull();
    });
});

describe('LlmEndpointResolverService', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('свои креды портала важнее общего env', async () => {
        const { resolver } = makeResolver(
            {
                LLM_FALLBACK_BASE_URL: 'https://env/v1',
                LLM_FALLBACK_MODEL: 'env-model',
            },
            {
                llmBaseUrl: 'https://portal/v1',
                llmKey: 'portal-key',
                llmModelName: 'portal-model',
            },
        );
        expect(await resolver.resolve(DOMAIN)).toEqual({
            baseUrl: 'https://portal/v1',
            apiKey: 'portal-key',
            model: 'portal-model',
            source: 'portal',
        });
    });

    it('у портала кредов нет — общий env; нет и его — null', async () => {
        const withEnv = makeResolver({
            LLM_FALLBACK_BASE_URL: 'https://env/v1',
            LLM_FALLBACK_API_KEY: 'env-key',
            LLM_FALLBACK_MODEL: 'env-model',
        });
        expect(await withEnv.resolver.resolve(DOMAIN)).toMatchObject({
            source: 'env',
            model: 'env-model',
        });

        const bare = makeResolver();
        expect(await bare.resolver.resolve(DOMAIN)).toBeNull();
    });

    it('Cloud.ru контура 1 уже настроен (CLOUDRU_API_KEY) — он же запасной endpoint без LLM_FALLBACK_*', async () => {
        const { resolver } = makeResolver({ CLOUDRU_API_KEY: 'cloud-key' });
        expect(await resolver.resolve(DOMAIN)).toEqual({
            baseUrl: 'https://foundation-models.api.cloud.ru/v1',
            apiKey: 'cloud-key',
            model: 'ai-sage/GigaChat3.5-432B-A28B',
            source: 'env',
        });

        const custom = makeResolver({
            CLOUDRU_API_KEY: 'k',
            CLOUDRU_BASE_URL: 'https://own/v1/',
            CLOUDRU_MODEL: 'Qwen/Qwen3-32B',
        });
        expect(await custom.resolver.resolve(DOMAIN)).toMatchObject({
            baseUrl: 'https://own/v1',
            model: 'Qwen/Qwen3-32B',
        });
    });

    /**
     * 01.12.2026: прежняя модель по умолчанию ушла из каталога Cloud.ru, и
     * каждый запасной вызов получал 503 — модель вынесена в настройку админки.
     */
    describe('модель Cloud.ru: админка, env, умолчание', () => {
        it('CLOUDRU_MODEL — настройка реестра: шлюз читает её из админки', () => {
            expect(LLM_ENV_ENDPOINT_KEYS).toContain('CLOUDRU_MODEL');
            expect(isVendorSettingKey('CLOUDRU_MODEL')).toBe(true);
            expect(CLOUDRU_DEFAULT_MODEL).toBe('ai-sage/GigaChat3.5-432B-A28B');
        });

        it('модель из админки важнее env', async () => {
            const { resolver } = makeResolver(
                { CLOUDRU_MODEL: 'env/model' },
                {},
                true,
                {
                    CLOUDRU_API_KEY: 'admin-ck',
                    CLOUDRU_MODEL: 'ai-sage/GigaChat3-10B-A1.8B',
                },
            );
            expect(await resolver.resolve(DOMAIN)).toEqual({
                baseUrl: CLOUDRU_DEFAULT_BASE_URL,
                apiKey: 'admin-ck',
                model: 'ai-sage/GigaChat3-10B-A1.8B',
                source: 'env',
            });
        });

        it('пустая или из пробелов модель — модель по умолчанию, Cloud.ru не выпадает', async () => {
            for (const blank of ['', '   ']) {
                const { resolver } = makeResolver({}, {}, true, {
                    CLOUDRU_API_KEY: 'admin-ck',
                    CLOUDRU_MODEL: blank,
                    CLOUDRU_BASE_URL: blank,
                });
                expect(await resolver.resolve(DOMAIN)).toMatchObject({
                    baseUrl: CLOUDRU_DEFAULT_BASE_URL,
                    model: CLOUDRU_DEFAULT_MODEL,
                });
            }
            // envEndpointOf экспортирован и берёт значения как есть, без обрезки.
            const raw: Record<string, string> = {
                CLOUDRU_API_KEY: 'k',
                CLOUDRU_MODEL: ' ',
            };
            expect(envEndpointOf(key => raw[key])).toMatchObject({
                model: CLOUDRU_DEFAULT_MODEL,
            });
        });

        it('явные LLM_FALLBACK_* по-прежнему важнее Cloud.ru с моделью', async () => {
            const { resolver } = makeResolver({
                LLM_FALLBACK_BASE_URL: 'https://own/v1',
                LLM_FALLBACK_MODEL: 'own-model',
                CLOUDRU_API_KEY: 'ck',
                CLOUDRU_MODEL: 'ai-sage/GigaChat3-10B-A1.8B',
            });
            expect(await resolver.resolve(DOMAIN)).toMatchObject({
                baseUrl: 'https://own/v1',
                model: 'own-model',
            });
        });
    });

    it('GROQ_API_KEY — запасной Groq, когда нет ни LLM_FALLBACK_*, ни Cloud.ru; GROQ_MODEL меняет модель', async () => {
        const { resolver } = makeResolver({ GROQ_API_KEY: 'gsk' });
        expect(await resolver.resolve(DOMAIN)).toEqual({
            baseUrl: 'https://api.groq.com/openai/v1',
            apiKey: 'gsk',
            model: 'openai/gpt-oss-120b',
            source: 'env',
        });

        const custom = makeResolver({
            GROQ_API_KEY: 'gsk',
            GROQ_MODEL: 'moonshotai/kimi-k2-instruct-0905',
        });
        expect(await custom.resolver.resolve(DOMAIN)).toMatchObject({
            model: 'moonshotai/kimi-k2-instruct-0905',
        });

        // Cloud.ru в РФ важнее Groq за рубежом.
        const both = makeResolver({
            GROQ_API_KEY: 'gsk',
            CLOUDRU_API_KEY: 'ck',
        });
        expect(await both.resolver.resolve(DOMAIN)).toMatchObject({
            baseUrl: 'https://foundation-models.api.cloud.ru/v1',
        });
    });

    it('ключи из админки (настройки вендора) важнее env: Groq при пустом env, Cloud.ru из админки впереди Groq из env', async () => {
        const groq = makeResolver({}, {}, true, { GROQ_API_KEY: 'admin-gsk' });
        expect(await groq.resolver.resolve(DOMAIN)).toMatchObject({
            baseUrl: 'https://api.groq.com/openai/v1',
            apiKey: 'admin-gsk',
            source: 'env',
        });

        const cloud = makeResolver({ GROQ_API_KEY: 'env-gsk' }, {}, true, {
            CLOUDRU_API_KEY: 'admin-ck',
        });
        expect(await cloud.resolver.resolve(DOMAIN)).toMatchObject({
            baseUrl: 'https://foundation-models.api.cloud.ru/v1',
            apiKey: 'admin-ck',
        });
    });

    it('ошибка чтения кредов портала не роняет вызов — берётся env', async () => {
        const { resolver, portalStore } = makeResolver({
            LLM_FALLBACK_BASE_URL: 'https://env/v1',
            LLM_FALLBACK_MODEL: 'env-model',
        });
        portalStore.getPortalByDomain.mockRejectedValueOnce(
            new Error('БД недоступна'),
        );
        expect(await resolver.resolve(DOMAIN)).toMatchObject({ source: 'env' });
    });

    it('кэш минуту: повторный вызов БД не трогает, invalidate сбрасывает', async () => {
        const { resolver, portalStore } = makeResolver();
        await resolver.resolve(DOMAIN);
        await resolver.resolve(DOMAIN);
        expect(portalStore.getPortalByDomain).toHaveBeenCalledTimes(1);
        resolver.invalidate(DOMAIN);
        await resolver.resolve(DOMAIN);
        expect(portalStore.getPortalByDomain).toHaveBeenCalledTimes(2);
    });
});
