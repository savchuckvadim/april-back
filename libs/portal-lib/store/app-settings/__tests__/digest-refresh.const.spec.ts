import {
    DIGEST_REFRESH_INTERVAL,
    resolveDigestRefreshIntervalMin,
} from '../lib/digest-refresh.const';

describe('resolveDigestRefreshIntervalMin', () => {
    it('пусто и мусор — 15 минут по умолчанию', () => {
        expect(DIGEST_REFRESH_INTERVAL.default).toBe(15);
        for (const value of [undefined, null, '', 'abc', NaN]) {
            expect(resolveDigestRefreshIntervalMin(value)).toBe(15);
        }
    });

    it('0 и отрицательное — выключено', () => {
        expect(resolveDigestRefreshIntervalMin(0)).toBe(0);
        expect(resolveDigestRefreshIntervalMin('0')).toBe(0);
        expect(resolveDigestRefreshIntervalMin(-5)).toBe(0);
    });

    it('в пределах 5–120: ниже — 5, выше — 120, строка с числом читается', () => {
        expect(resolveDigestRefreshIntervalMin(1)).toBe(5);
        expect(resolveDigestRefreshIntervalMin(20)).toBe(20);
        expect(resolveDigestRefreshIntervalMin('45')).toBe(45);
        expect(resolveDigestRefreshIntervalMin(500)).toBe(120);
    });
});
