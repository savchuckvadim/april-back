import { clientAddressOf } from '../lib/client-address.util';
import { MinuteRateLimiter } from '../lib/minute-rate-limiter';

const NOW = 1_800_000_000_000;

describe('MinuteRateLimiter', () => {
    it('сверх предела — нет, через минуту — снова да', () => {
        const limiter = new MinuteRateLimiter(2, 10);
        expect(limiter.tryConsume('a', NOW)).toBe(true);
        expect(limiter.tryConsume('a', NOW + 1)).toBe(true);
        expect(limiter.tryConsume('a', NOW + 2)).toBe(false);
        expect(limiter.tryConsume('b', NOW + 2)).toBe(true);
        expect(limiter.tryConsume('a', NOW + 60_000)).toBe(true);
    });

    it('разных ключей не больше потолка: перебор адресов память не займёт', () => {
        const limiter = new MinuteRateLimiter(5, 2);
        expect(limiter.tryConsume('a', NOW)).toBe(true);
        expect(limiter.tryConsume('b', NOW)).toBe(true);
        expect(limiter.tryConsume('c', NOW)).toBe(false);
        expect(limiter.tryConsume('a', NOW)).toBe(true);
    });
});

describe('clientAddressOf: ключ ограничителя', () => {
    const socket = { remoteAddress: '10.0.0.1' };

    it.each([
        [{ 'x-real-ip': '1.1.1.1', 'x-forwarded-for': '9.9.9.9' }, '1.1.1.1'],
        // Первый в списке прислал клиент — ему верить нельзя.
        [{ 'x-forwarded-for': 'fake, 2.2.2.2' }, '2.2.2.2'],
        [{}, '10.0.0.1'],
    ])('%p -> %s', (headers, expected) => {
        expect(clientAddressOf({ headers, socket })).toBe(expected);
    });

    it('адреса нет вовсе — общий ключ, а не исключение', () => {
        expect(clientAddressOf({ headers: {} })).toBe('unknown');
    });
});
