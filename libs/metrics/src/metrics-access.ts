import { isIPv4, isIPv6 } from 'node:net';

/** Заголовки, которые ставит обратный прокси (nginx и т.п.): их наличие = запрос пришёл снаружи. */
export const PROXY_HEADERS = [
    'x-forwarded-for',
    'x-real-ip',
    'forwarded',
    'x-forwarded-host',
    'x-forwarded-proto',
] as const;

const IPV4_MAPPED_PREFIX = '::ffff:';
const IPV4_OCTETS = 4;
const MAX_OCTET = 255;

/** Приводит IPv4-mapped IPv6 (::ffff:172.18.0.5) к обычному IPv4. */
function normalizeAddress(address: string): string {
    const lower = address.trim().toLowerCase();
    return lower.startsWith(IPV4_MAPPED_PREFIX)
        ? lower.slice(IPV4_MAPPED_PREFIX.length)
        : lower;
}

function parseIPv4(address: string): number[] | null {
    if (!isIPv4(address)) return null;
    const octets = address.split('.').map(Number);
    const valid =
        octets.length === IPV4_OCTETS &&
        octets.every(o => Number.isInteger(o) && o >= 0 && o <= MAX_OCTET);
    return valid ? octets : null;
}

/** true для loopback (127/8, ::1) и частных сетей (10/8, 172.16/12, 192.168/16). */
export function isInternalAddress(rawAddress: string | undefined): boolean {
    if (!rawAddress) return false;
    const address = normalizeAddress(rawAddress);
    if (isIPv6(address)) return address === '::1';
    const octets = parseIPv4(address);
    if (!octets) return false;
    const [a, b] = octets;
    return (
        a === 127 ||
        a === 10 ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168)
    );
}

export type HeadersLike = Readonly<
    Record<string, string | string[] | undefined>
>;

/** В запросе есть хотя бы один заголовок обратного прокси. */
export function hasProxyHeaders(headers: HeadersLike): boolean {
    return PROXY_HEADERS.some(name => headers[name] !== undefined);
}

const DNS_LABEL = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;
const MAX_LABEL_LENGTH = 63;
const FORBIDDEN_LABELS: ReadonlySet<string> = new Set(['localhost']);
// 1-65535 без ведущих нулей: back:0, back:00000, back:065535 — отказ.
const PORT_PATTERN = /^[1-9][0-9]{0,4}$/;
const MAX_PORT = 65535;

/** Имя хоста из заголовка Host: без порта, в нижнем регистре, IPv6 в скобках сохранён как есть. */
export function parseHostName(
    hostHeader: string | string[] | undefined,
): string | null {
    if (typeof hostHeader !== 'string') return null;
    const host = hostHeader.trim().toLowerCase();
    if (!host) return null;
    if (host.startsWith('[')) {
        const end = host.indexOf(']');
        return end === -1 ? null : host.slice(0, end + 1);
    }
    const colon = host.indexOf(':');
    if (colon === -1) return host;
    const port = host.slice(colon + 1);
    // Порт — только цифры 1-65535; fe80::1, back:abc, back:1:2, back: — отказ.
    if (!PORT_PATTERN.test(port) || Number(port) > MAX_PORT) return null;
    return host.slice(0, colon) || null;
}

/**
 * Host — одна DNS-метка без точек: имя сервиса compose (back, kpi-report-sales).
 * localhost не разрешён: nginx с proxy_pass на localhost:PORT шлёт именно его.
 * Публичный домен, IP и [::1] — не метка.
 */
export function isInternalHostName(
    hostHeader: string | string[] | undefined,
): boolean {
    const name = parseHostName(hostHeader);
    return (
        name !== null &&
        !FORBIDDEN_LABELS.has(name) &&
        name.length <= MAX_LABEL_LENGTH &&
        DNS_LABEL.test(name)
    );
}

const MAX_REASON_HOST_LENGTH = 100;

/** Тип причины отказа: ключ лимита журнала (значение от клиента в него не входит). */
export const DENY_KINDS = {
    noRequest: 'нет запроса',
    externalAddress: 'внешний адрес',
    proxyHeader: 'заголовок прокси',
    host: 'Host',
} as const;

export type MetricsDenyKind = (typeof DENY_KINDS)[keyof typeof DENY_KINDS];

export interface MetricsDenyReason {
    kind: MetricsDenyKind;
    /** Уточнение для журнала: имя заголовка / значение Host; у внешнего адреса пусто. */
    detail: string;
}

/** Текст причины для журнала: «Host "a.ru"», «заголовок прокси x-real-ip». */
export function formatMetricsDenyReason(reason: MetricsDenyReason): string {
    return reason.detail ? `${reason.kind} ${reason.detail}` : reason.kind;
}

function formatHostDetail(raw: string | string[] | undefined): string {
    return typeof raw === 'string'
        ? JSON.stringify(raw.slice(0, MAX_REASON_HOST_LENGTH))
        : '(нет)';
}

/**
 * Причина отказа в метриках (null — доступ разрешён). Адрес берём только из
 * сокета (не req.ip и не заголовки — их подделывают).
 */
export function getMetricsDenyReason(
    socketAddress: string | undefined,
    headers: HeadersLike,
): MetricsDenyReason | null {
    if (!isInternalAddress(socketAddress)) {
        return { kind: DENY_KINDS.externalAddress, detail: '' };
    }
    const proxyHeader = PROXY_HEADERS.find(name => headers[name] !== undefined);
    if (proxyHeader) {
        return { kind: DENY_KINDS.proxyHeader, detail: proxyHeader };
    }
    if (!isInternalHostName(headers['host'])) {
        return {
            kind: DENY_KINDS.host,
            detail: formatHostDetail(headers['host']),
        };
    }
    return null;
}

/**
 * Можно ли отдать метрики: адрес сокета внутренний И заголовков прокси нет
 * И Host — одна метка (запрос по имени сервиса docker-сети, а не по домену).
 */
export function canReadMetrics(
    socketAddress: string | undefined,
    headers: HeadersLike,
): boolean {
    return getMetricsDenyReason(socketAddress, headers) === null;
}
