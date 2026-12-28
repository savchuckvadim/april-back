import { register } from 'prom-client';
import { LABEL_OTHER } from '../../labels/bounded-label';
import {
    HTTP_PORTAL_REQUEST_DURATION_SECONDS,
    HTTP_PORTAL_REQUESTS_TOTAL,
} from '../../metrics.constants';
import { knownPortals } from '../known-portals';
import { recordPortalRequest } from '../portal-request-metrics';

const KNOWN = 'known.bitrix24.ru';

/** Счётчик запросов: «домен класс» → сколько. */
const counted = async (): Promise<Record<string, number>> => {
    const metric = register.getSingleMetric(HTTP_PORTAL_REQUESTS_TOTAL);
    const { values } = await metric!.get();
    return Object.fromEntries(
        values.map(({ labels, value }) => [
            `${labels.domain} ${labels.status_class}`,
            value,
        ]),
    );
};

describe('запросы по порталам клиентов', () => {
    beforeEach(() => {
        register.getSingleMetric(HTTP_PORTAL_REQUESTS_TOTAL)?.reset();
        register.getSingleMetric(HTTP_PORTAL_REQUEST_DURATION_SECONDS)?.reset();
        knownPortals.admit(KNOWN);
    });

    it('знакомый портал: свой домен и класс ответа', async () => {
        recordPortalRequest({ body: { domain: KNOWN } }, '201', 0.2);
        recordPortalRequest({ query: { domain: KNOWN } }, '404', 0.1);
        recordPortalRequest({ body: { domain: KNOWN } }, '500', 3);

        expect(await counted()).toEqual({
            [`${KNOWN} 2xx`]: 1,
            [`${KNOWN} 4xx`]: 1,
            [`${KNOWN} 5xx`]: 1,
        });
    });

    it('незнакомый домен из тела — other и места не занимает', async () => {
        recordPortalRequest({ body: { domain: 'fake.example.ru' } }, '200', 1);
        recordPortalRequest({ body: { domain: 'fake.example.ru' } }, '200', 1);

        expect(await counted()).toEqual({ [`${LABEL_OTHER} 2xx`]: 2 });
    });

    it('домен из проверенной сессии знаком сразу', async () => {
        const domain = 'session.bitrix24.ru';
        recordPortalRequest({ user: { domain } }, '200', 1);

        expect(await counted()).toEqual({ [`${domain} 2xx`]: 1 });
    });

    it('запрос без домена не считается', async () => {
        recordPortalRequest({ body: {} }, '200', 1);

        expect(await counted()).toEqual({});
    });

    it('время ответа пишется по порталу', async () => {
        recordPortalRequest({ body: { domain: KNOWN } }, '200', 2);

        const text = await register.getSingleMetricAsString(
            HTTP_PORTAL_REQUEST_DURATION_SECONDS,
        );
        expect(text).toContain(
            `${HTTP_PORTAL_REQUEST_DURATION_SECONDS}_sum{domain="${KNOWN}"} 2`,
        );
    });
});
