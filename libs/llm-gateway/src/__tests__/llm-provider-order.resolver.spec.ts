import { Logger } from '@nestjs/common';
import { AI_LLM_PROVIDER_CODES } from '@lib/portal-lib/store/ai-settings/portal-ai-settings.types';
import { LlmProviderOrderResolver } from '../llm-provider-order.resolver';
import { normalizeProviderOrder } from '../llm-provider-order.util';
import { LLM_PROVIDER_CODES } from '../structured-llm.types';

const DOMAIN = 'test.bitrix24.ru';

const makeResolver = (
    values: Record<string, string> = {},
    portalOrder: unknown = null,
) => {
    const portalAiSettings = {
        getByDomain: jest
            .fn()
            .mockResolvedValue(
                portalOrder === null ? null : { llmProviderOrder: portalOrder },
            ),
    };
    const config = { get: (key: string) => values[key] };
    return {
        resolver: new LlmProviderOrderResolver(
            config as never,
            portalAiSettings as never,
        ),
        portalAiSettings,
    };
};

describe('коды провайдеров шлюза и настроек портала совпадают', () => {
    it('LLM_PROVIDER_CODES === AI_LLM_PROVIDER_CODES (дубль в portal-lib из-за направления зависимости)', () => {
        expect([...LLM_PROVIDER_CODES]).toEqual([...AI_LLM_PROVIDER_CODES]);
    });
});

describe('normalizeProviderOrder', () => {
    it('чистит мусор и дубли; пусто — null', () => {
        expect(
            normalizeProviderOrder([
                'ai-rag',
                ' vibecode ',
                'gpt',
                'ai-rag',
                7,
            ]),
        ).toEqual(['ai-rag', 'vibecode']);
        expect(normalizeProviderOrder([])).toBeNull();
        expect(normalizeProviderOrder(['gpt'])).toBeNull();
    });
});

describe('LlmProviderOrderResolver — порядок портала важнее общего', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('без настроек портала — общий порядок из env (или по умолчанию)', async () => {
        const byDefault = makeResolver();
        expect(await byDefault.resolver.orderFor(DOMAIN)).toEqual([
            'vibecode',
            'openai-compatible',
        ]);

        const fromEnv = makeResolver({
            LLM_PROVIDER_ORDER: 'openai-compatible,vibecode,ai-rag',
        });
        expect(await fromEnv.resolver.orderFor(DOMAIN)).toEqual([
            'openai-compatible',
            'vibecode',
            'ai-rag',
        ]);
        expect(fromEnv.resolver.fallbackOrder).toEqual([
            'openai-compatible',
            'vibecode',
            'ai-rag',
        ]);
    });

    it('у портала свой порядок — он и действует; мусор в нём — общий порядок', async () => {
        const own = makeResolver({}, ['openai-compatible', 'vibecode']);
        expect(await own.resolver.orderFor(DOMAIN)).toEqual([
            'openai-compatible',
            'vibecode',
        ]);

        const garbage = makeResolver({}, ['gpt-5']);
        expect(await garbage.resolver.orderFor(DOMAIN)).toEqual([
            'vibecode',
            'openai-compatible',
        ]);
    });

    it('ошибка чтения настроек — общий порядок; кэш минуту, invalidate сбрасывает', async () => {
        const { resolver, portalAiSettings } = makeResolver({}, [
            'openai-compatible',
        ]);
        portalAiSettings.getByDomain.mockRejectedValueOnce(
            new Error('БД недоступна'),
        );
        expect(await resolver.orderFor(DOMAIN)).toEqual([
            'vibecode',
            'openai-compatible',
        ]);
        // Закэшировался общий порядок — до сброса портал не перечитывается.
        expect(await resolver.orderFor(DOMAIN)).toEqual([
            'vibecode',
            'openai-compatible',
        ]);
        expect(portalAiSettings.getByDomain).toHaveBeenCalledTimes(1);

        resolver.invalidate(DOMAIN);
        expect(await resolver.orderFor(DOMAIN)).toEqual(['openai-compatible']);
    });
});

/** Резолвер над записью настроек портала целиком (null — строки нет). */
const resolverOver = (record: Record<string, unknown> | null) => {
    const portalAiSettings = {
        getByDomain: jest.fn().mockResolvedValue(record),
    };
    return {
        resolver: new LlmProviderOrderResolver(
            { get: () => undefined } as never,
            portalAiSettings as never,
        ),
        portalAiSettings,
    };
};

describe('LlmProviderOrderResolver — температура портала', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('llmTemperature портала — как задана, ноль — значение', async () => {
        expect(
            await resolverOver({ llmTemperature: 0.3 }).resolver.temperatureFor(
                DOMAIN,
            ),
        ).toBe(0.3);
        expect(
            await resolverOver({ llmTemperature: 0 }).resolver.temperatureFor(
                DOMAIN,
            ),
        ).toBe(0);
    });

    it('не задана, строки нет, не число или ошибка чтения — null', async () => {
        for (const record of [
            { llmTemperature: null },
            {},
            null,
            { llmTemperature: NaN },
        ]) {
            expect(
                await resolverOver(record).resolver.temperatureFor(DOMAIN),
            ).toBeNull();
        }
        const failing = resolverOver({ llmTemperature: 0.3 });
        failing.portalAiSettings.getByDomain.mockRejectedValueOnce(
            new Error('БД недоступна'),
        );
        expect(await failing.resolver.temperatureFor(DOMAIN)).toBeNull();
    });

    it('пустой домен или домен не пришёл (undefined/null в обход типов) — портала нет, настройки не читаются', async () => {
        const { resolver, portalAiSettings } = resolverOver({
            llmTemperature: 0.3,
        });

        expect(await resolver.temperatureFor('  ')).toBeNull();
        for (const missing of [undefined, null]) {
            await expect(
                resolver.temperatureFor(missing as unknown as string),
            ).resolves.toBeNull();
        }
        expect(portalAiSettings.getByDomain).not.toHaveBeenCalled();
    });

    it('порядок и температура — одним чтением на домен, и подряд, и параллельно', async () => {
        const { resolver, portalAiSettings } = resolverOver({
            llmProviderOrder: ['openai-compatible'],
            llmTemperature: 0.2,
        });

        const [order, temperature] = await Promise.all([
            resolver.orderFor(DOMAIN),
            resolver.temperatureFor(DOMAIN),
        ]);
        expect(order).toEqual(['openai-compatible']);
        expect(temperature).toBe(0.2);
        expect(await resolver.temperatureFor(DOMAIN)).toBe(0.2);
        expect(await resolver.orderFor(DOMAIN)).toEqual(['openai-compatible']);
        expect(portalAiSettings.getByDomain).toHaveBeenCalledTimes(1);

        // Другой домен — своё чтение; сброс — перечитать.
        await resolver.temperatureFor('other.bitrix24.ru');
        expect(portalAiSettings.getByDomain).toHaveBeenCalledTimes(2);
        resolver.invalidate(DOMAIN);
        await resolver.temperatureFor(DOMAIN);
        expect(portalAiSettings.getByDomain).toHaveBeenCalledTimes(3);
    });

    it('кэш живёт минуту: по истечении настройки перечитываются', async () => {
        let clock = 1_700_000_000_000;
        jest.spyOn(Date, 'now').mockImplementation(() => clock);
        const { resolver, portalAiSettings } = resolverOver({
            llmTemperature: 0.2,
        });

        await resolver.temperatureFor(DOMAIN);
        clock += 59_000;
        await resolver.temperatureFor(DOMAIN);
        expect(portalAiSettings.getByDomain).toHaveBeenCalledTimes(1);

        clock += 2_000;
        portalAiSettings.getByDomain.mockResolvedValueOnce({
            llmTemperature: 1,
        });
        expect(await resolver.temperatureFor(DOMAIN)).toBe(1);
        expect(portalAiSettings.getByDomain).toHaveBeenCalledTimes(2);
    });
});
