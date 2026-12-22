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

/**
 * Можно ли отдать метрики: адрес сокета внутренний И заголовков прокси нет.
 * Адрес берём только из сокета (не req.ip и не заголовки — их подделывают).
 */
export function canReadMetrics(
    socketAddress: string | undefined,
    headers: HeadersLike,
): boolean {
    return isInternalAddress(socketAddress) && !hasProxyHeaders(headers);
}
