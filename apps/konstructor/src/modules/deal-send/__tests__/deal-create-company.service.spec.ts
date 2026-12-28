import { Logger } from '@nestjs/common';
import {
    DealCreateCompanyService,
    dealCreateCompanyKey,
} from '../services/deal-create-company.service';
import { DOMAIN, makeRedis, REQUEST_KEY } from './deal-send.fixtures';

const COMPANY_ID = 117699;
const OTHER_KEY = 'b2c3d4e5-0000-4000-8000-000000000002';

const setup = () => {
    const redis = makeRedis();
    return { redis, companies: new DealCreateCompanyService(redis.service) };
};
const press = (requestKey: string, companyId?: number) => ({
    domain: DOMAIN,
    companyId,
    requestKey,
});

describe('DealCreateCompanyService: одна компания — одна создаваемая сделка', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('второе нажатие получает ключ первого, повтор первого — свой же', async () => {
        const { companies } = setup();

        await expect(
            companies.join(press(REQUEST_KEY, COMPANY_ID)),
        ).resolves.toBe(REQUEST_KEY);
        await expect(
            companies.join(press(OTHER_KEY, COMPANY_ID)),
        ).resolves.toBe(REQUEST_KEY);
        await expect(
            companies.join(press(REQUEST_KEY, COMPANY_ID)),
        ).resolves.toBe(REQUEST_KEY);
    });

    it('другая компания и сделка без компании — свой ключ', async () => {
        const { companies } = setup();
        await companies.join(press(REQUEST_KEY, COMPANY_ID));

        await expect(companies.join(press(OTHER_KEY, 5))).resolves.toBe(
            OTHER_KEY,
        );
        await expect(companies.join(press(OTHER_KEY))).resolves.toBe(OTHER_KEY);
    });

    // дальше компанию бережёт проверка открытых сделок
    it('сделка появилась — ключ снят, новое нажатие идёт со своим', async () => {
        const { redis, companies } = setup();
        await companies.join(press(REQUEST_KEY, COMPANY_ID));

        await companies.release(press(REQUEST_KEY, COMPANY_ID));

        expect(redis.store.has(dealCreateCompanyKey(DOMAIN, COMPANY_ID))).toBe(
            false,
        );
        await expect(
            companies.join(press(OTHER_KEY, COMPANY_ID)),
        ).resolves.toBe(OTHER_KEY);
    });

    it('Redis не отвечает — нажатие идёт со своим ключом', async () => {
        const { redis, companies } = setup();
        redis.client.set.mockRejectedValue(new Error('Redis down'));
        redis.client.del.mockRejectedValue(new Error('Redis down'));

        await expect(
            companies.join(press(REQUEST_KEY, COMPANY_ID)),
        ).resolves.toBe(REQUEST_KEY);
        await expect(
            companies.release(press(REQUEST_KEY, COMPANY_ID)),
        ).resolves.toBeUndefined();
    });
});
