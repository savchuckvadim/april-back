jest.mock('@lib/shared', () => ({
    ...jest.requireActual<Record<string, unknown>>('@lib/shared'),
    delay: jest.fn().mockResolvedValue(undefined),
}));

import {
    BadGatewayException,
    ConflictException,
    GatewayTimeoutException,
    Logger,
} from '@nestjs/common';
import type { BitrixService } from '@lib/bitrix';
import { DealCreateRejectedException } from '../lib/deal-create-rejected.exception';
import { DEAL_CREATE_BITRIX_TIMEOUT_MS } from '../lib/deal-send-job.options';
import {
    DealCreateTraceService,
    dealCreateTraceKey,
} from '../services/deal-create-trace.service';
import {
    DEAL_CREATE_SETTLE_MS,
    DealCreateService,
} from '../services/deal-create.service';
import {
    bitrixError,
    DOMAIN,
    lostAnswer,
    makeRedis,
    REQUEST_KEY,
} from './deal-send.fixtures';

const DEAL_ID = 555;
const FIELDS = { TITLE: 'ООО Ромашка', CATEGORY_ID: '97' };
const ORIGIN = { ORIGINATOR_ID: 'april-konstructor', ORIGIN_ID: REQUEST_KEY };
const FOUND = { result: [{ ID: String(DEAL_ID), ORIGIN_ID: REQUEST_KEY }] };
const NOTHING = { result: [] };

const setup = () => {
    const redis = makeRedis();
    const deal = {
        set: jest.fn().mockResolvedValue({ result: DEAL_ID }),
        getList: jest.fn().mockResolvedValue(NOTHING),
    };
    const service = new DealCreateService(
        new DealCreateTraceService(redis.service),
    );
    const create = (owner = 'operation-1') =>
        service.create({
            bitrix: { deal } as unknown as BitrixService,
            domain: DOMAIN,
            requestKey: REQUEST_KEY,
            owner,
            fields: FIELDS,
        });
    return { redis, deal, create };
};

describe('DealCreateService: одно нажатие — одна сделка', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(new Date('2026-12-28T18:00:00Z'));
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    /** Минута тишины после обрыва прошла. */
    const settle = () => jest.advanceTimersByTime(DEAL_CREATE_SETTLE_MS);

    it('создаёт с меткой нажатия, как легаси, без автоповтора', async () => {
        const { deal, create } = setup();

        await expect(create()).resolves.toEqual({
            dealId: DEAL_ID,
            replayed: false,
        });
        expect(deal.set).toHaveBeenCalledWith(
            { ...FIELDS, ...ORIGIN },
            { REGISTER_SONET_EVENT: 'Y' },
            { retries: 0 },
        );
        expect(deal.getList).not.toHaveBeenCalled();
    });

    it('повтор после успеха — та же сделка, в Битрикс не ходим', async () => {
        const { deal, create } = setup();
        await create();

        await expect(create('operation-2')).resolves.toEqual({
            dealId: DEAL_ID,
            replayed: true,
        });
        expect(deal.set).toHaveBeenCalledTimes(1);
    });

    it('два запроса одновременно — создаёт один, второй получает 409', async () => {
        const { deal, create } = setup();

        const [first, second] = await Promise.allSettled([
            create('operation-1'),
            create('operation-2'),
        ]);

        expect(first.status).toBe('fulfilled');
        expect(second).toMatchObject({
            status: 'rejected',
            reason: expect.any(ConflictException) as unknown,
        });
        expect(deal.set).toHaveBeenCalledTimes(1);
    });

    describe('Битрикс отказал: сделки точно нет', () => {
        it('ошибка в полях — причина менеджеру, следующая попытка создаёт сразу', async () => {
            const { deal, create } = setup();
            deal.set.mockRejectedValueOnce(bitrixError(400, 'ERROR_CORE'));

            await expect(create()).rejects.toThrow(
                new DealCreateRejectedException(
                    'Битрикс не создал сделку: ERROR_CORE: причина',
                ),
            );
            await expect(create('operation-2')).resolves.toMatchObject({
                dealId: DEAL_ID,
            });
            expect(deal.getList).not.toHaveBeenCalled();
        });

        it.each([
            ['лимит запросов', 503, 'QUERY_LIMIT_EXCEEDED'],
            ['лимит времени метода', 429, 'OPERATION_TIME_LIMIT'],
        ])(
            '%s — сбой временный: задание повторит',
            async (_name, status, code) => {
                const { deal, create } = setup();
                deal.set.mockRejectedValueOnce(bitrixError(status, code));

                const error: unknown = await create().catch(
                    (reason: unknown) => reason,
                );

                expect(error).toBeInstanceOf(BadGatewayException);
                expect(error).not.toBeInstanceOf(DealCreateRejectedException);
            },
        );
    });

    describe('Битрикс не ответил: сделка могла появиться', () => {
        it('появилась — находим по метке и возвращаем её', async () => {
            const { deal, create } = setup();
            deal.set.mockRejectedValueOnce(lostAnswer());
            deal.getList.mockResolvedValueOnce(FOUND);

            await expect(create()).resolves.toEqual({
                dealId: DEAL_ID,
                replayed: false,
            });
            expect(deal.getList).toHaveBeenCalledWith(
                ORIGIN,
                ['ID', 'ORIGIN_ID'],
                { ID: 'DESC' },
            );
            expect(deal.set).toHaveBeenCalledTimes(1);
        });

        it('сбой сервера Битрикса (500) — тоже без ответа', async () => {
            const { deal, create } = setup();
            deal.set.mockRejectedValueOnce(
                bitrixError(500, 'INTERNAL_SERVER_ERROR'),
            );
            deal.getList.mockResolvedValueOnce(FOUND);

            await expect(create()).resolves.toMatchObject({ dealId: DEAL_ID });
        });

        it('ответ пришёл без номера — ищем по метке', async () => {
            const { deal, create } = setup();
            deal.set.mockResolvedValueOnce({ result: 0 });
            deal.getList.mockResolvedValueOnce(FOUND);

            await expect(create()).resolves.toMatchObject({ dealId: DEAL_ID });
        });

        it('пока не видно — 504, повтор в течение минуты только ищет', async () => {
            const { deal, create } = setup();
            deal.set.mockRejectedValueOnce(lostAnswer());
            await expect(create()).rejects.toBeInstanceOf(
                GatewayTimeoutException,
            );

            await expect(create('operation-2')).rejects.toBeInstanceOf(
                ConflictException,
            );
            expect(deal.set).toHaveBeenCalledTimes(1);

            deal.getList.mockResolvedValueOnce(FOUND);
            await expect(create('operation-3')).resolves.toEqual({
                dealId: DEAL_ID,
                replayed: true,
            });
            expect(deal.set).toHaveBeenCalledTimes(1);
        });

        it('минута прошла, сделки нет — создаём новую', async () => {
            const { deal, create } = setup();
            deal.set.mockRejectedValueOnce(lostAnswer());
            await create().catch(() => undefined);
            settle();

            await expect(create('operation-2')).resolves.toEqual({
                dealId: DEAL_ID,
                replayed: false,
            });
            expect(deal.set).toHaveBeenCalledTimes(2);
        });

        it('минута прошла, пришли двое — создаёт один', async () => {
            const { deal, create } = setup();
            deal.set.mockRejectedValueOnce(lostAnswer());
            await create().catch(() => undefined);
            settle();

            const results = await Promise.allSettled([
                create('operation-2'),
                create('operation-3'),
            ]);

            expect(results.map(result => result.status).sort()).toEqual([
                'fulfilled',
                'rejected',
            ]);
            expect(deal.set).toHaveBeenCalledTimes(2);
        });

        it('пока один искал, другой уже создал — вторую не создаём', async () => {
            const { redis, deal, create } = setup();
            deal.set.mockRejectedValueOnce(lostAnswer());
            await create().catch(() => undefined);
            settle();
            // поиск ответил пустым списком уже после чужой удачной попытки
            deal.getList.mockImplementationOnce(() => {
                redis.store.set(
                    dealCreateTraceKey(DOMAIN, REQUEST_KEY),
                    String(DEAL_ID),
                );
                return Promise.resolve(NOTHING);
            });

            await expect(create('operation-2')).rejects.toBeInstanceOf(
                ConflictException,
            );
            expect(deal.set).toHaveBeenCalledTimes(1);
        });

        // фильтр по незнакомому полю Битрикс молча пропускает
        it('в ответе на поиск чужая сделка — её не берём', async () => {
            const { deal, create } = setup();
            deal.set.mockRejectedValueOnce(lostAnswer());
            deal.getList.mockResolvedValueOnce({
                result: [{ ID: '9000', ORIGIN_ID: null }],
            });

            await expect(create()).rejects.toBeInstanceOf(
                GatewayTimeoutException,
            );
        });

        it('поиск не удался — новую не создаём даже после минуты', async () => {
            const { deal, create } = setup();
            deal.set.mockRejectedValueOnce(lostAnswer());
            await create().catch(() => undefined);
            settle();
            deal.getList.mockRejectedValueOnce(lostAnswer());

            await expect(create('operation-2')).rejects.toBeInstanceOf(
                BadGatewayException,
            );
            expect(deal.set).toHaveBeenCalledTimes(1);
        });
    });

    describe('процесс оборвался посреди создания', () => {
        const interrupted = (owner: string) =>
            JSON.stringify({ state: 'pending', owner, at: Date.now() });

        it('то же задание начато заново — сначала ищет сделку', async () => {
            const { redis, deal, create } = setup();
            redis.store.set(
                dealCreateTraceKey(DOMAIN, REQUEST_KEY),
                interrupted('operation-1'),
            );
            deal.getList.mockResolvedValueOnce(FOUND);

            await expect(create('operation-1')).resolves.toEqual({
                dealId: DEAL_ID,
                replayed: true,
            });
            expect(deal.set).not.toHaveBeenCalled();
        });

        // запрос мог уйти: Битрикс отвечает до конца срока и ещё минуту дописывает
        it('то же задание не создаёт вторую, пока Битрикс может дописывать первую', async () => {
            const { redis, deal, create } = setup();
            redis.store.set(
                dealCreateTraceKey(DOMAIN, REQUEST_KEY),
                interrupted('operation-1'),
            );
            const canStillAppearMs =
                DEAL_CREATE_BITRIX_TIMEOUT_MS + DEAL_CREATE_SETTLE_MS;

            jest.advanceTimersByTime(canStillAppearMs - 1);
            await expect(create('operation-1')).rejects.toBeInstanceOf(
                ConflictException,
            );
            expect(deal.set).not.toHaveBeenCalled();

            jest.advanceTimersByTime(1);
            await expect(create('operation-1')).resolves.toMatchObject({
                dealId: DEAL_ID,
            });
            expect(deal.set).toHaveBeenCalledTimes(1);
        });

        it('другой запрос ждёт, пока попытка не признана брошенной', async () => {
            const { redis, deal, create } = setup();
            redis.store.set(
                dealCreateTraceKey(DOMAIN, REQUEST_KEY),
                interrupted('operation-1'),
            );
            await expect(create('operation-2')).rejects.toBeInstanceOf(
                ConflictException,
            );
            expect(deal.getList).not.toHaveBeenCalled();

            jest.advanceTimersByTime(4 * 60_000);
            await expect(create('operation-2')).resolves.toMatchObject({
                dealId: DEAL_ID,
            });
        });
    });

    // Сделка уже создана: ошибка лишила бы фронт её номера.
    it('след не записался — номер сделки всё равно возвращаем', async () => {
        const { redis, create } = setup();
        redis.client.set
            .mockResolvedValueOnce('OK')
            .mockRejectedValueOnce(new Error('Redis down'));

        await expect(create()).resolves.toMatchObject({ dealId: DEAL_ID });
    });

    it('след прежней версии бэка («pending») — попытка идёт, ждём', async () => {
        const { redis, deal, create } = setup();
        redis.store.set(dealCreateTraceKey(DOMAIN, REQUEST_KEY), 'pending');

        await expect(create()).rejects.toBeInstanceOf(ConflictException);
        expect(deal.set).not.toHaveBeenCalled();
    });
});
