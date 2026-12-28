import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { PBXService } from '@lib/pbx';
import { InnerDealService } from '../../inner-deal/services/inner-deal.service';
import { DealCreateJobDto } from '../dto/deal-create-job.dto';
import {
    dealCreateLatestKey,
    dealSendLatestKey,
} from '../lib/deal-send-job.options';
import { DealCreateJobService } from '../services/deal-create-job.service';
import { DealCreateService } from '../services/deal-create.service';
import { DealSendLatestService } from '../services/deal-send-latest.service';
import { DOMAIN, makeRedis, REQUEST_KEY } from './deal-send.fixtures';

const OPERATION_ID = '6f2c1d4e-8a7b-4c3d-9e1f-0a1b2c3d4e5f';
const LATER_ID = '7a3d2e5f-9b8c-4d4e-8f2a-1b2c3d4e5f60';
const DEAL_ID = 555;
const SNAPSHOT = { userId: 1, templateId: 7, rows: '{"schemaVersion":2}' };
const CREATE_KEY = dealCreateLatestKey(DOMAIN, REQUEST_KEY);
const DEAL_KEY = dealSendLatestKey({ domain: DOMAIN, dealId: DEAL_ID });
const SUPERSEDED = { fields: 0, rows: null, superseded: true };

const setup = () => {
    const steps: string[] = [];
    const step = (name: string) => () => {
        steps.push(name);
        return Promise.resolve({ result: true });
    };
    const bitrix = {
        deal: { update: jest.fn(step('поля')) },
        productRow: { set: jest.fn(step('строки')) },
    };
    const creator = {
        create: jest.fn(() => {
            steps.push('сделка');
            return Promise.resolve({ dealId: DEAL_ID, replayed: false });
        }),
    };
    const innerDeals = { upsertSnapshot: jest.fn(step('сборка')) };
    const redis = makeRedis();
    redis.store.set(CREATE_KEY, OPERATION_ID);
    const service = new DealCreateJobService(
        {
            init: jest.fn().mockResolvedValue({ bitrix }),
        } as unknown as PBXService,
        creator as unknown as DealCreateService,
        new DealSendLatestService(redis.service),
        innerDeals as unknown as InnerDealService,
    );

    const data: DealCreateJobDto = {
        domain: DOMAIN,
        requestKey: REQUEST_KEY,
        createFields: { TITLE: 'ООО Ромашка' },
        fields: { UF_CRM_1: 'Гарант-Офис' },
        productRows: [
            { productName: 'Гарант-Офис', price: 7000 },
        ] as DealCreateJobDto['productRows'],
        snapshot: SNAPSHOT,
    };
    const job = {
        id: OPERATION_ID,
        data,
        update: jest.fn((next: DealCreateJobDto) => {
            job.data = next;
            steps.push('номер в статусе');
            return Promise.resolve();
        }),
    };
    return {
        steps,
        bitrix,
        creator,
        innerDeals,
        redis,
        job,
        run: () => service.run(job as unknown as Job<DealCreateJobDto>),
    };
};

describe('DealCreateJobService: новая сделка фоном', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('сделка, сборка под ней, номер в статусе, затем поля и строки', async () => {
        const { steps, creator, innerDeals, redis, job, run } = setup();

        await expect(run()).resolves.toEqual({ fields: 1, rows: 1 });

        expect(steps).toEqual([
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
                fields: { TITLE: 'ООО Ромашка' },
            }),
        );
        expect(innerDeals.upsertSnapshot).toHaveBeenCalledWith({
            ...SNAPSHOT,
            domain: DOMAIN,
            dealId: DEAL_ID,
        });
        expect(redis.store.get(DEAL_KEY)).toBe(OPERATION_ID);
        // сборка своё отработала: в Redis её больше не держим
        expect(job.data).toMatchObject({ dealId: DEAL_ID, snapshot: null });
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

    it('сборка не сохранилась — сделка и поля всё равно на месте', async () => {
        const { innerDeals, run } = setup();
        innerDeals.upsertSnapshot.mockRejectedValueOnce(
            new Error('база недоступна'),
        );

        await expect(run()).resolves.toEqual({ fields: 1, rows: 1 });
    });

    // первое нажатие ждало Битрикс, менеджер поправил сборку и нажал ещё раз
    it('нажали ещё раз — номер отдаём, сборку и поля пишет позднее нажатие', async () => {
        const { redis, bitrix, innerDeals, job, run } = setup();
        redis.store.set(CREATE_KEY, LATER_ID);

        await expect(run()).resolves.toEqual(SUPERSEDED);

        expect(job.data.dealId).toBe(DEAL_ID);
        expect(innerDeals.upsertSnapshot).not.toHaveBeenCalled();
        expect(bitrix.deal.update).not.toHaveBeenCalled();
        expect(redis.store.has(DEAL_KEY)).toBe(false);
    });

    it('пока повтор ждал, сделку сохранили из конструктора — старое не пишем', async () => {
        const { redis, bitrix, run } = setup();
        bitrix.deal.update.mockRejectedValueOnce(new Error('таймаут'));
        await run().catch(() => undefined);
        redis.store.set(DEAL_KEY, LATER_ID);

        await expect(run()).resolves.toEqual(SUPERSEDED);
        expect(bitrix.deal.update).toHaveBeenCalledTimes(1);
    });
});
