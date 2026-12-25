import type { IncomingHttpHeaders } from 'node:http';

const UNKNOWN_ADDRESS = 'unknown';

const first = (value: string | string[] | undefined): string | undefined =>
    Array.isArray(value) ? value[0] : value;

/**
 * Адрес клиента — только ключ ограничителя частоты (в журнал и метки не
 * пишется). Приложение стоит за nginx: адрес сокета там общий на всех,
 * поэтому сперва X-Real-IP, затем последний в X-Forwarded-For (его дописал
 * ближайший прокси), и лишь потом сокет.
 */
export function clientAddressOf(request: {
    headers: IncomingHttpHeaders;
    socket?: { remoteAddress?: string };
}): string {
    const forwarded = first(request.headers['x-forwarded-for'])
        ?.split(',')
        .pop()
        ?.trim();
    return (
        first(request.headers['x-real-ip'])?.trim() ||
        forwarded ||
        request.socket?.remoteAddress ||
        UNKNOWN_ADDRESS
    );
}
