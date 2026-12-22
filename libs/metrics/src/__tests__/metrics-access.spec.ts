import {
    canReadMetrics,
    getMetricsDenyReason,
    DENY_KINDS,
    formatMetricsDenyReason,
    isInternalAddress,
    isInternalHostName,
    parseHostName,
} from '../metrics-access';

const LOCAL = { host: 'back:3000' };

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

    it('частный адрес, без заголовков прокси, Host — имя сервиса -> можно', () => {
        expect(canReadMetrics('172.18.0.5', { host: 'back:3000' })).toBe(true);
        expect(canReadMetrics('10.1.2.3', { host: 'back:3000' })).toBe(true);
        expect(canReadMetrics('192.168.1.10', { host: 'admin:3000' })).toBe(
            true,
        );
    });

    it('IPv4-mapped IPv6 -> можно', () => {
        expect(canReadMetrics('::ffff:172.18.0.5', LOCAL)).toBe(true);
        expect(canReadMetrics('::ffff:8.8.8.8', LOCAL)).toBe(false);
    });

    it('loopback -> можно', () => {
        expect(canReadMetrics('127.0.0.1', LOCAL)).toBe(true);
        expect(canReadMetrics('::1', LOCAL)).toBe(true);
    });

    it('Host с точкой, IP, IPv6 или пустой/отсутствует -> нельзя', () => {
        const from = (host: string | undefined) =>
            canReadMetrics('172.18.0.5', host === undefined ? {} : { host });
        expect(from('api.kpi-sales.april-app.ru')).toBe(false);
        expect(from('127.0.0.1:3005')).toBe(false);
        expect(from('[::1]:3000')).toBe(false);
        expect(from('')).toBe(false);
        expect(from(undefined)).toBe(false);
    });

    it('Host массивом (повтор заголовка) -> нельзя', () => {
        expect(canReadMetrics('172.18.0.5', { host: ['back', 'back'] })).toBe(
            false,
        );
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

describe('isInternalHostName', () => {
    it.each([
        ['back:3000', true],
        ['kpi-report-sales:3000', true],
        ['localhost:3000', false],
        ['LOCALHOST', false],
        ['fe80::1', false],
        ['back:abc', false],
        ['back:1:2', false],
        ['back:', false],
        ['back:70000', false],
        ['back:0x10', false],
        ['back:0', false],
        ['back:00000', false],
        ['back:065535', false],
        ['back:65536', false],
        ['back:65535', true],
        ['back:1', true],
        ['Back', true],
        ['127.0.0.1:3005', false],
        ['api.kpi-sales.april-app.ru', false],
        ['[::1]:3000', false],
        ['', false],
        ['-bad', false],
        [':3000', false],
        ['[::1', false],
        [undefined, false],
    ])('%s -> %s', (host, expected) => {
        expect(isInternalHostName(host)).toBe(expected);
    });

    it('слишком длинная метка (больше 63 символов) -> нельзя', () => {
        expect(isInternalHostName('a'.repeat(64))).toBe(false);
        expect(isInternalHostName('a'.repeat(63))).toBe(true);
    });
});

describe('parseHostName', () => {
    it('снимает порт, приводит регистр, сохраняет IPv6 в скобках', () => {
        expect(parseHostName('Back:3000')).toBe('back');
        expect(parseHostName(' [::1]:3000 ')).toBe('[::1]');
        expect(parseHostName(undefined)).toBeNull();
    });
});

describe('getMetricsDenyReason', () => {
    it('внешний адрес', () => {
        const reason = getMetricsDenyReason('8.8.8.8', LOCAL);
        expect(reason).toEqual({
            kind: DENY_KINDS.externalAddress,
            detail: '',
        });
        expect(formatMetricsDenyReason(reason!)).toBe('внешний адрес');
    });

    it('заголовок прокси', () => {
        const reason = getMetricsDenyReason('172.18.0.5', {
            host: 'back',
            'x-real-ip': '1.1.1.1',
        });
        expect(reason).toEqual({
            kind: DENY_KINDS.proxyHeader,
            detail: 'x-real-ip',
        });
        expect(formatMetricsDenyReason(reason!)).toBe(
            'заголовок прокси x-real-ip',
        );
    });

    it('Host с точками и отсутствующий Host', () => {
        const withDots = getMetricsDenyReason('172.18.0.5', {
            host: 'api.example.ru',
        });
        expect(withDots).toEqual({
            kind: DENY_KINDS.host,
            detail: '"api.example.ru"',
        });
        expect(formatMetricsDenyReason(withDots!)).toBe(
            'Host "api.example.ru"',
        );
        expect(getMetricsDenyReason('172.18.0.5', {})).toEqual({
            kind: DENY_KINDS.host,
            detail: '(нет)',
        });
    });

    it('доступ разрешён -> null', () => {
        expect(getMetricsDenyReason('172.18.0.5', LOCAL)).toBeNull();
    });

    it('обрезает Host до 100 символов', () => {
        const reason = getMetricsDenyReason('172.18.0.5', {
            host: 'x.'.repeat(200),
        });
        expect(reason?.detail).toBe(JSON.stringify('x.'.repeat(50)));
    });
});
