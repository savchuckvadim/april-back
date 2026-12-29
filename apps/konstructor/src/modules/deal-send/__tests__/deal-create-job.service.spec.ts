import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { getCallContext } from '@lib/core/call-context';
import { PBXService } from '@lib/pbx';
import { InnerDealService } from '../../inner-deal/services/inner-deal.service';
import { DealCreateJobDto } from '../dto/deal-create-job.dto';
import {
    DEAL_CREATE_BITRIX_TIMEOUT_MS,
    dealCreateLatestKey,
    dealSendLatestKey,
} from '../lib/deal-send-job.options';
import { OpenCompanyDealException } from '../lib/open-company-deal.exception';
import {
    DealCreateCompanyService,
    dealCreateCompanyKey,
} from '../services/deal-create-company.service';
import { DealCreateJobService } from '../services/deal-create-job.service';
import { DealCreateService } from '../services/deal-create.service';
import { DealSendLatestService } from '../services/deal-send-latest.service';
import { OpenCompanyDealService } from '../services/open-company-deal.service';
import { DOMAIN, makeRedis, REQUEST_KEY } from './deal-send.fixtures';

const OPERATION_ID = '6f2c1d4e-8a7b-4c3d-9e1f-0a1b2c3d4e5f';
const OTHER_ID = '7a3d2e5f-9b8c-4d4e-8f2a-1b2c3d4e5f60';
const DEAL_ID = 555;
const COMPANY_ID = '117699';
const SNAPSHOT = { userId: 1, templateId: 7, rows: '{"schemaVersion":2}' };
const CREATE_KEY = dealCreateLatestKey(DOMAIN, REQUEST_KEY);
const DEAL_KEY = dealSendLatestKey({ domain: DOMAIN, dealId: DEAL_ID });
const COMPANY_KEY = dealCreateCompanyKey(DOMAIN, COMPANY_ID);
const SUPERSEDED = { fields: 0, rows: null, superseded: true };
/** Когда нажали «Создать сделку». */
const PRESSED_AT = 1_000_000;

const setup = () => {
    const steps: string[] = [];
    const timeouts: Record<string, number | undefined> = {};
    const step = (name: string) => () => {
        steps.push(name);
        timeouts[name] = getCallContext().requestTimeoutMs;
        return Promise.resolve({ result: true });
    };
    const bitrix = {
        deal: {
            getList: jest.fn((): Promise<{ result: unknown[] }> => {
                steps.push('сделки компании');
                return Promise.resolve({ result: [] });
            }),
            update: jest.fn(step('поля')),
        },
        productRow: { set: jest.fn(step('строки')) },
    };
    const creator = {
        create: jest.fn(async () => {
            await step('сделка')();
            return { dealId: DEAL_ID, replayed: false };
        }),
    };
    const innerDeals = {
        findSnapshot: jest.fn(
            (): Promise<{ rows: string } | null> => Promise.resolve(null),
        ),
        upsertSnapshot: jest.fn(step('сборка')),
    };
    const redis = makeRedis();
    redis.store.set(CREATE_KEY, OPERATION_ID);
    redis.store.set(COMPANY_KEY, REQUEST_KEY);
    const service = new DealCreateJobService(
        {
            init: jest.fn().mockResolvedValue({ bitrix }),
        } as unknown as PBXService,
        new OpenCompanyDealService(),
        creator as unknown as DealCreateService,
        new DealCreateCompanyService(redis.service),
        new DealSendLatestService(redis.service),
        innerDeals as unknown as InnerDealService,
    );

    const data: DealCreateJobDto = {
        domain: DOMAIN,
        requestKey: REQUEST_KEY,
        createFields: {
            TITLE: 'ООО Ромашка',
            COMPANY_ID: COMPANY_ID,
            CATEGORY_ID: '97',
        },
        finalStageIds: ['C97:WON'],
        fields: { UF_CRM_1: 'Гарант-Офис' },
        productRows: [
            { productName: 'Гарант-Офис', price: 7000 },
        ] as DealCreateJobDto['productRows'],
        snapshot: SNAPSHOT,
    };
    const getJob = jest.fn(
        (): Promise<{ timestamp: number } | null> => Promise.resolve(null),
    );
    const job = {
        id: OPERATION_ID,
        timestamp: PRESSED_AT,
        queue: { getJob },
        data,
        update: jest.fn((next: DealCreateJobDto) => {
            job.data = next;
            steps.push('номер в статусе');
            return Promise.resolve();
        }),
    };
    /** Сделку уже сохраняли другим заданием, раньше или позже нажатия. */
    const saveByOther = (timestamp: number) => {
        redis.store.set(DEAL_KEY, OTHER_ID);
        getJob.mockResolvedValue({ timestamp });
    };
    return {
        steps,
        timeouts,
        bitrix,
        creator,
        innerDeals,
        redis,
        job,
        saveByOther,
        run: () => service.run(job as unknown as Job<DealCreateJobDto>),
    };
};

describe('DealCreateJobService: новая сделка фоном', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('сделка, сборка под ней, номер в статусе, затем поля и строки', async () => {
        const { steps, creator, innerDeals, redis, job, run } = setup();

        await expect(run()).resolves.toEqual({ fields: 1, rows: 1 });

        expect(steps).toEqual([
            'сделки компании',
            'сделка',
            'сборка',
            'номер в статусе',
            'поля',
            'строки',
        ]);
        expect(creator.create).toHaveBeenCalledWith(
            expect.objectContaining({
                domain: DOMAIN,
                requestKey: REQUEST_KEY,
                owner: OPERATION_ID,
                fields: job.data.createFields,
            }),
        );
        expect(innerDeals.upsertSnapshot).toHaveBeenCalledWith({
            ...SNAPSHOT,
            domain: DOMAIN,
            dealId: DEAL_ID,
        });
        expect(redis.store.get(DEAL_KEY)).toBe(OPERATION_ID);
        // дальше компанию бережёт проверка открытых сделок
        expect(redis.store.has(COMPANY_KEY)).toBe(false);
        // сборка своё отработала: в Redis её больше не держим
        expect(job.data).toMatchObject({ dealId: DEAL_ID, snapshot: null });
    });

    it('создания Битрикс ждём дольше, чем записи полей и строк', async () => {
        const { timeouts, run } = setup();

        await run();

        expect(timeouts['сделка']).toBe(DEAL_CREATE_BITRIX_TIMEOUT_MS);
        expect(timeouts['поля']).toBeUndefined();
        expect(timeouts['строки']).toBeUndefined();
    });

    it('у компании уже есть открытая сделка — вторую не создаём', async () => {
        const { bitrix, creator, run } = setup();
        bitrix.deal.getList.mockResolvedValue({
            result: [{ ID: '777', STAGE_ID: 'C97:NEW' }],
        });

        await expect(run()).rejects.toThrow(new OpenCompanyDealException(777));
        expect(creator.create).not.toHaveBeenCalled();
    });

    it('поля не легли — повтор пишет в ту же сделку, новую не создаёт', async () => {
        const { bitrix, creator, innerDeals, run } = setup();
        bitrix.deal.update.mockRejectedValueOnce(new Error('таймаут'));

        await expect(run()).rejects.toThrow('таймаут');
        await expect(run()).resolves.toEqual({ fields: 1, rows: 1 });

        expect(creator.create).toHaveBeenCalledTimes(1);
        expect(innerDeals.upsertSnapshot).toHaveBeenCalledTimes(1);
        expect(bitrix.deal.update).toHaveBeenLastCalledWith(DEAL_ID, {
            UF_CRM_1: 'Гарант-Офис',
        });
    });

    describe('сборка под сделкой', () => {
        // поля Битрикс может не принять вовсе, а вкладку уже закрыли
        it('база ответила со второго раза — сборка ложится раньше полей', async () => {
            const { innerDeals, bitrix, job, run } = setup();
            innerDeals.upsertSnapshot.mockRejectedValueOnce(
                new Error('база недоступна'),
            );
            bitrix.deal.update.mockRejectedValue(new Error('таймаут'));

            await expect(run()).rejects.toThrow('таймаут');

            expect(innerDeals.upsertSnapshot).toHaveBeenCalledTimes(2);
            expect(job.data.snapshot).toBeNull();
        });

        // вкладку закрыли, и сохранить сборку больше некому
        it('база лежит — сборка остаётся в задании, повтор её сохраняет', async () => {
            const { innerDeals, creator, job, run } = setup();
            innerDeals.upsertSnapshot
                .mockRejectedValueOnce(new Error('база недоступна'))
                .mockRejectedValueOnce(new Error('база недоступна'));

            await expect(run()).rejects.toThrow('сборка конструктора');
            expect(job.data).toMatchObject({
                dealId: DEAL_ID,
                snapshot: SNAPSHOT,
            });

            await expect(run()).resolves.toEqual({ fields: 1, rows: 1 });
            expect(creator.create).toHaveBeenCalledTimes(1);
            expect(job.data.snapshot).toBeNull();
        });

        // ответ Битрикса терялся, и сделку открыли из CRM раньше задания
        it('в сделке уже есть сборка — её не перетираем', async () => {
            const { innerDeals, job, run } = setup();
            innerDeals.findSnapshot.mockResolvedValue({ rows: '{"new":1}' });

            await run();

            expect(innerDeals.upsertSnapshot).not.toHaveBeenCalled();
            expect(job.data.snapshot).toBeNull();
        });

        it('сделку создало прошлое нажатие — сборка этого его заменяет', async () => {
            const { innerDeals, redis, saveByOther, run } = setup();
            innerDeals.findSnapshot.mockResolvedValue({ rows: '{"old":1}' });
            saveByOther(PRESSED_AT - 1);

            await expect(run()).resolves.toEqual({ fields: 1, rows: 1 });

            expect(innerDeals.upsertSnapshot).toHaveBeenCalledTimes(1);
            expect(redis.store.get(DEAL_KEY)).toBe(OPERATION_ID);
        });

        it('сборку прошлого нажатия заменяем и тогда, когда база ответила не сразу', async () => {
            const { innerDeals, job, saveByOther, run } = setup();
            innerDeals.findSnapshot.mockResolvedValue({ rows: '{"old":1}' });
            innerDeals.upsertSnapshot.mockRejectedValueOnce(
                new Error('база недоступна'),
            );
            saveByOther(PRESSED_AT - 1);

            await expect(run()).resolves.toEqual({ fields: 1, rows: 1 });

            expect(innerDeals.upsertSnapshot).toHaveBeenCalledTimes(2);
            expect(job.data.snapshot).toBeNull();
        });
    });

    describe('пишет последнее сохранение', () => {
        // первое нажатие ждало Битрикс, менеджер поправил сборку и нажал ещё раз
        it('нажали ещё раз — номер отдаём, сборку и поля пишет позднее нажатие', async () => {
            const { redis, bitrix, innerDeals, job, run } = setup();
            redis.store.set(CREATE_KEY, OTHER_ID);

            await expect(run()).resolves.toEqual(SUPERSEDED);

            expect(job.data.dealId).toBe(DEAL_ID);
            expect(innerDeals.upsertSnapshot).not.toHaveBeenCalled();
            expect(bitrix.deal.update).not.toHaveBeenCalled();
            // отметка сделки — за этим заданием: позднее нажатие новее её и
            // заменит сборку, которую успеет сохранить вкладка этого
            expect(redis.store.get(DEAL_KEY)).toBe(OPERATION_ID);
        });

        // сделка появилась без ответа: её открыли из CRM и сохранили раньше задания
        it('сделку сохранили позже нажатия — задание своё не пишет', async () => {
            const { bitrix, innerDeals, redis, saveByOther, run } = setup();
            saveByOther(PRESSED_AT + 1);

            await expect(run()).resolves.toEqual(SUPERSEDED);

            expect(innerDeals.upsertSnapshot).not.toHaveBeenCalled();
            expect(bitrix.deal.update).not.toHaveBeenCalled();
            expect(redis.store.get(DEAL_KEY)).toBe(OTHER_ID);
        });

        it('пока повтор ждал, сделку сохранили из конструктора — старое не пишем', async () => {
            const { redis, bitrix, run } = setup();
            bitrix.deal.update.mockRejectedValueOnce(new Error('таймаут'));
            await run().catch(() => undefined);
            redis.store.set(DEAL_KEY, OTHER_ID);

            await expect(run()).resolves.toEqual(SUPERSEDED);
            expect(bitrix.deal.update).toHaveBeenCalledTimes(1);
        });
    });
});
