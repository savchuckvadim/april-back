import {
    isDigestRefreshHealthy,
    type DigestRefreshState,
} from '../lib/digest-refresh-state.util';

const NOW = new Date('2026-12-22T09:00:00Z');
const DOMAIN = 'a.bitrix24.ru';

const cacheWith = (state: DigestRefreshState | null) => ({
    get: jest.fn(() => Promise.resolve(state)),
    set: jest.fn(),
});

const minutesAgo = (minutes: number): string =>
    new Date(NOW.getTime() - minutes * 60_000).toISOString();

describe('isDigestRefreshHealthy (жив ли фон портала)', () => {
    it('удачное обновление не старше трёх интервалов — жив', async () => {
        const cache = cacheWith({ at: minutesAgo(1), okAt: minutesAgo(44) });
        expect(
            await isDigestRefreshHealthy(cache as never, DOMAIN, 15, NOW),
        ).toBe(true);
    });

    it('удачное обновление старше трёх интервалов (вне окна, сбои) — не жив', async () => {
        const cache = cacheWith({ at: minutesAgo(1), okAt: minutesAgo(46) });
        expect(
            await isDigestRefreshHealthy(cache as never, DOMAIN, 15, NOW),
        ).toBe(false);
    });

    it('были только неудачные попытки (нет okAt) — не жив', async () => {
        const cache = cacheWith({ at: minutesAgo(1) });
        expect(
            await isDigestRefreshHealthy(cache as never, DOMAIN, 15, NOW),
        ).toBe(false);
    });

    it('состояния нет или интервал 0 (фон выключен) — не жив', async () => {
        expect(
            await isDigestRefreshHealthy(
                cacheWith(null) as never,
                DOMAIN,
                15,
                NOW,
            ),
        ).toBe(false);
        const cache = cacheWith({ at: minutesAgo(1), okAt: minutesAgo(1) });
        expect(
            await isDigestRefreshHealthy(cache as never, DOMAIN, 0, NOW),
        ).toBe(false);
        expect(cache.get).not.toHaveBeenCalled();
    });

    it('сбой чтения кэша — не жив (части не застывают)', async () => {
        const cache = {
            get: jest.fn(() => Promise.reject(new Error('redis'))),
            set: jest.fn(),
        };
        expect(
            await isDigestRefreshHealthy(cache as never, DOMAIN, 15, NOW),
        ).toBe(false);
    });
});
