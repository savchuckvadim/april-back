import {
    HTTP_PORTAL_REQUEST_DURATION_SECONDS,
    HTTP_PORTAL_REQUESTS_TOTAL,
} from '../metrics.constants';
import {
    getOrCreateCounter,
    getOrCreateHistogram,
    quietly,
} from '../registry/metric-registry.util';
import { knownPortals } from './known-portals';
import { PortalRequestLike, requestDomainOf } from './request-domain.util';

/**
 * Запросы к приложению по порталам клиентов. Отдельно от
 * `http_requests_total`: там разрез по маршрутам, и портал умножил бы
 * сотни маршрутов на число клиентов. Здесь маршрута нет — рядов до 31 × 3 на
 * приложение.
 */
const requests = getOrCreateCounter({
    name: HTTP_PORTAL_REQUESTS_TOTAL,
    help: 'HTTP-запросы по порталам: класс ответа 2xx/4xx/5xx',
    labelNames: ['domain', 'status_class'],
});
const duration = getOrCreateHistogram({
    name: HTTP_PORTAL_REQUEST_DURATION_SECONDS,
    help: 'Время ответа приложения по порталам, секунды',
    labelNames: ['domain'],
    buckets: [0.1, 0.3, 1, 3, 10, 30],
});

/**
 * Учесть запрос портала. Запрос без домена не считается; домен, которого
 * приложение не знает, идёт в `other` (см. {@link knownPortals}).
 */
export const recordPortalRequest = (
    request: PortalRequestLike,
    status: string,
    seconds: number,
): void =>
    quietly(() => {
        const found = requestDomainOf(request);
        if (!found) return;
        const domain = found.verified
            ? knownPortals.admit(found.domain)
            : knownPortals.peek(found.domain);
        requests.inc({ domain, status_class: `${status.charAt(0)}xx` });
        duration.observe({ domain }, seconds);
    });
