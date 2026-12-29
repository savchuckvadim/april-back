import {
    Logger,
    ServiceUnavailableException,
    UnprocessableEntityException,
} from '@nestjs/common';
import { PBXService } from '@lib/pbx';
import { JobNames } from '@lib/queue/constants/job-names.enum';
import { QueueNames } from '@lib/queue/constants/queue-names.enum';
import { QueueDispatcherService } from '@lib/queue/dispatch/queue-dispatcher.service';
import { DealCreateBackgroundDto } from '../dto/deal-create-background.dto';
import {
    DEAL_CREATE_JOB_OPTIONS,
    dealCreateLatestKey,
} from '../lib/deal-send-job.options';
import { DealCreateCompanyService } from '../services/deal-create-company.service';
import { DealSendLatestService } from '../services/deal-send-latest.service';
import { DealSendPlanService } from '../services/deal-send-plan.service';
import { DealSendSupplyTextsService } from '../services/deal-send-supply-texts.service';
import { DealCreateBackgroundUseCase } from '../use-cases/deal-create-background.use-case';
import { DOMAIN, makeRedis, REQUEST_KEY } from './deal-send.fixtures';

const DEAL_FIELDS: Record<string, string> = {
    complect_name: 'UF_CRM_COMPLECT',
    document_provider: 'UF_CRM_DOCUMENT_PROVIDER',
};
const SALES_BASE = {
    code: 'sales_base',
    bitrixId: '97',
    stages: [
        { code: 'sales_offer_create', bitrixId: 'PREPARATION' },
        { code: 'sales_success', bitrixId: 'WON' },
    ],
};

const setup = ({ categories = [SALES_BASE] as unknown[] } = {}) => {
    const bitrix = { deal: { set: jest.fn(), getList: jest.fn() } };
    const portalModel = {
        getDeal: () => ({ categories }),
        getDealCategoryByCode: (code: string) =>
            (categories as { code: string }[]).find(item => item.code === code),
        getDealFieldBitrixIdByCode: (code: string) => DEAL_FIELDS[code] ?? '',
        getDealFields: () =>
            Object.entries(DEAL_FIELDS).map(([code, bitrixId]) => ({
                code,
                bitrixId,
            })),
        getFieldBitrixId: (item: { bitrixId: string }) => item.bitrixId,
        getMeasureByCode: () => undefined,
    };
    const redis = makeRedis();
    const dispatcher = { dispatch: jest.fn().mockResolvedValue({}) };
    const useCase = new DealCreateBackgroundUseCase(
        new DealSendPlanService(
            {
                init: jest
                    .fn()
                    .mockResolvedValue({ bitrix, PortalModel: portalModel }),
            } as unknown as PBXService,
            {
                enrich: (fields: unknown) => Promise.resolve(fields),
            } as unknown as DealSendSupplyTextsService,
        ),
        new DealCreateCompanyService(redis.service),
        new DealSendLatestService(redis.service),
        dispatcher as unknown as QueueDispatcherService,
    );
    return { useCase, bitrix, redis, dispatcher };
};

const OTHER_KEY = 'b2c3d4e5-0000-4000-8000-000000000002';
const SNAPSHOT = { userId: 187, templateId: 7, rows: '{"schemaVersion":2}' };

const dto = (): DealCreateBackgroundDto =>
    ({
        domain: DOMAIN,
        requestKey: REQUEST_KEY,
        userId: 187,
        companyId: 117699,
        dealName: 'ООО Ромашка',
        fields: [
            { code: 'complect_name', appType: 'product', value: 'Гарант-Офис' },
            {
                code: 'document_provider',
                appType: 'document',
                value: 'Гарант-Сервис',
            },
            { code: 'supply', appType: 'product', value: '1 ОД' },
        ],
        productRows: [
            { productName: 'Гарант-Офис', price: 7000, quantity: 12 },
        ],
        snapshot: SNAPSHOT,
    }) as DealCreateBackgroundDto;

describe('DealCreateBackgroundUseCase', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        jest.spyOn(Logger.prototype, 'error').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('отвечает сразу: сделку создаёт очередь, Битрикс в запросе не ждём', async () => {
        const { useCase, bitrix, redis, dispatcher } = setup();

        const accepted = await useCase.execute(dto());

        expect(bitrix.deal.set).not.toHaveBeenCalled();
        expect(dispatcher.dispatch).toHaveBeenCalledWith(
            QueueNames.KONSTRUCTOR_DEAL_SEND,
            JobNames.KONSTRUCTOR_DEAL_CREATE,
            {
                domain: DOMAIN,
                requestKey: REQUEST_KEY,
                createFields: {
                    TITLE: 'ООО Ромашка',
                    CATEGORY_ID: '97',
                    STAGE_ID: 'C97:PREPARATION',
                    OPENED: 'Y',
                    CURRENCY_ID: 'RUB',
                    PROBABILITY: 30,
                    ASSIGNED_BY_ID: '187',
                    COMPANY_ID: '117699',
                    UF_CRM_DOCUMENT_PROVIDER: 'Гарант-Сервис',
                },
                finalStageIds: ['C97:WON'],
                fields: {
                    UF_CRM_COMPLECT: 'Гарант-Офис',
                    UF_CRM_DOCUMENT_PROVIDER: 'Гарант-Сервис',
                    COMPANY_ID: '117699',
                },
                productRows: [
                    expect.objectContaining({ productName: 'Гарант-Офис' }),
                ],
                snapshot: SNAPSHOT,
            },
            accepted.operationId,
            DEAL_CREATE_JOB_OPTIONS,
        );
        // что не запишется, менеджер видит сразу
        expect(accepted).toMatchObject({
            skipped: [{ code: 'supply', reason: 'not_on_portal' }],
            warnings: [],
        });
        expect(redis.store.get(dealCreateLatestKey(DOMAIN, REQUEST_KEY))).toBe(
            accepted.operationId,
        );
    });

    // Битрикс висел, менеджер обновил страницу и нажал снова: ключ уже другой
    it('сделку компании уже создают — новое нажатие идёт к той же сделке', async () => {
        const { useCase, redis, dispatcher } = setup();
        await useCase.execute(dto());

        const second = await useCase.execute({
            ...dto(),
            requestKey: OTHER_KEY,
        });

        expect(dispatcher.dispatch).toHaveBeenLastCalledWith(
            QueueNames.KONSTRUCTOR_DEAL_SEND,
            JobNames.KONSTRUCTOR_DEAL_CREATE,
            expect.objectContaining({ requestKey: REQUEST_KEY }),
            second.operationId,
            DEAL_CREATE_JOB_OPTIONS,
        );
        // сборку и поля запишет оно: первое нажатие уже не последнее
        expect(redis.store.get(dealCreateLatestKey(DOMAIN, REQUEST_KEY))).toBe(
            second.operationId,
        );
    });

    it('нет воронки — 422 сразу, задания нет', async () => {
        const { useCase, dispatcher } = setup({ categories: [] });

        await expect(useCase.execute(dto())).rejects.toBeInstanceOf(
            UnprocessableEntityException,
        );
        expect(dispatcher.dispatch).not.toHaveBeenCalled();
    });

    it('нет стадии «Документы» — предупреждение в ответе', async () => {
        const { useCase } = setup({
            categories: [{ ...SALES_BASE, stages: [] }],
        });

        await expect(useCase.execute(dto())).resolves.toMatchObject({
            warnings: ['stage_not_found'],
        });
    });

    it('очередь не отвечает — 503, сделки нет', async () => {
        const { useCase, dispatcher } = setup();
        dispatcher.dispatch.mockRejectedValueOnce(new Error('Redis down'));

        await expect(useCase.execute(dto())).rejects.toBeInstanceOf(
            ServiceUnavailableException,
        );
    });
});
