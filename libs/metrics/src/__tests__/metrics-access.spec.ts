import { canReadMetrics, isInternalAddress } from '../metrics-access';

describe('canReadMetrics', () => {
    it('внешний IP -> нельзя', () => {
        expect(canReadMetrics('8.8.8.8', {})).toBe(false);
        expect(canReadMetrics('2001:db8::1', {})).toBe(false);
    });

    it('частный адрес + x-forwarded-for -> нельзя', () => {
        expect(
            canReadMetrics('172.18.0.5', { 'x-forwarded-for': '1.2.3.4' }),
        ).toBe(false);
    });

    it('частный адрес + x-real-ip -> нельзя', () => {
        expect(canReadMetrics('172.18.0.5', { 'x-real-ip': '1.2.3.4' })).toBe(
            false,
        );
    });

    it.each(['forwarded', 'x-forwarded-host', 'x-forwarded-proto'])(
        'частный адрес + %s -> нельзя',
        header => {
            expect(canReadMetrics('10.0.0.2', { [header]: 'x' })).toBe(false);
        },
    );

    it('частный адрес без заголовков -> можно', () => {
        expect(canReadMetrics('172.18.0.5', {})).toBe(true);
        expect(canReadMetrics('10.1.2.3', { host: 'back:3000' })).toBe(true);
        expect(canReadMetrics('192.168.1.10', {})).toBe(true);
    });

    it('IPv4-mapped IPv6 -> можно', () => {
        expect(canReadMetrics('::ffff:172.18.0.5', {})).toBe(true);
        expect(canReadMetrics('::ffff:8.8.8.8', {})).toBe(false);
    });

    it('loopback -> можно', () => {
        expect(canReadMetrics('127.0.0.1', {})).toBe(true);
        expect(canReadMetrics('::1', {})).toBe(true);
    });

    it('пустой или неизвестный адрес -> нельзя', () => {
        expect(canReadMetrics(undefined, {})).toBe(false);
        expect(canReadMetrics('', {})).toBe(false);
        expect(canReadMetrics('unknown', {})).toBe(false);
    });
});

describe('isInternalAddress', () => {
    it('границы диапазонов 172.16/12', () => {
        expect(isInternalAddress('172.15.0.1')).toBe(false);
        expect(isInternalAddress('172.16.0.1')).toBe(true);
        expect(isInternalAddress('172.31.255.255')).toBe(true);
        expect(isInternalAddress('172.32.0.1')).toBe(false);
    });

    it('публичные рядом с частными', () => {
        expect(isInternalAddress('11.0.0.1')).toBe(false);
        expect(isInternalAddress('192.169.0.1')).toBe(false);
        expect(isInternalAddress('128.0.0.1')).toBe(false);
    });
});
