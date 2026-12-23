import { Logger } from '@nestjs/common';
import { BitrixService, IBXDeal } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import {
    PozvonSendInput,
    PozvonSendWriter,
} from '../services/pozvon-send.writer';

/**
 * Отправка клиента в прозвон. Главное, что проверяем: в режиме прозвона НЕ
 * создаётся ни задачи, ни сделки ХО, ни строк KPI (работу ведёт робот), а у
 * клиента остаётся одна открытая основная — лишние уходят в «Дубль».
 */

const POZVON = { categoryId: '97', stageId: 'C97:UC_YJOC8K' };
const BOT = 643;
const NOW = '2026-12-21T10:00:00+03:00';

const deal = (dealId: number, stageId = 'C97:COLD') => ({
    dealId,
    stageId,
    responsibleId: 100,
});

/** Слепок портала: «Дубль» установлен, поля следа есть. */
const portalModel = (over?: {
    stages?: Array<{ code: string; bitrixId: string }>;
    fields?: Record<string, string>;
}): PortalModel => {
    const fields = over?.fields ?? {
        op_pozvon_last_at: 'POZVON_AT',
        op_pozvon_count: 'POZVON_N',
    };
    return {
        getDealCategoryByCode: () => ({
            bitrixId: '97',
            stages: over?.stages ?? [
                { code: 'sales_duplicate', bitrixId: 'DUPLICATE' },
                { code: 'sales_double', bitrixId: 'APOLOGY' },
            ],
        }),
        getEntityFieldByCode: (_entity: string, code: string) =>
            fields[code] ? { bitrixId: fields[code] } : undefined,
    } as unknown as PortalModel;
};

type DealUpdate = [number | string, Partial<IBXDeal>];

const makeWriter = (options?: {
    portal?: PortalModel;
    failDealUpdate?: number;
    currentDeal?: Record<string, unknown>;
    currentCompany?: Record<string, unknown>;
}) => {
    const dealUpdates: DealUpdate[] = [];
    const dealSets: Partial<IBXDeal>[] = [];
    const companyUpdates: Array<[number | string, unknown]> = [];
    const taskAdd = jest.fn();
    const listAdd = jest.fn();

    const bitrix = {
        deal: {
            get: jest.fn(() =>
                Promise.resolve(options?.currentDeal ?? { ID: 1 }),
            ),
            update: jest.fn((id: number | string, data: Partial<IBXDeal>) => {
                dealUpdates.push([id, data]);
                return Number(id) === options?.failDealUpdate
                    ? Promise.reject(new Error('500'))
                    : Promise.resolve({});
            }),
            set: jest.fn((data: Partial<IBXDeal>) => {
                dealSets.push(data);
                return Promise.resolve({ result: 777 });
            }),
        },
        company: {
            get: jest.fn(() =>
                Promise.resolve(options?.currentCompany ?? { ID: 7 }),
            ),
            update: jest.fn((id: number | string, data: unknown) => {
                companyUpdates.push([id, data]);
                return Promise.resolve({});
            }),
        },
        task: { add: taskAdd },
        listItem: { add: listAdd },
    } as unknown as BitrixService;

    return {
        writer: new PozvonSendWriter(
            bitrix,
            options?.portal ?? portalModel(),
            'gsr.bitrix24.ru',
        ),
        dealUpdates,
        dealSets,
        companyUpdates,
        taskAdd,
        listAdd,
    };
};

const input = (over?: Partial<PozvonSendInput>): PozvonSendInput => ({
    key: 'company:77',
    companyId: 77,
    baseDeal: deal(224707),
    extraDeals: [],
    ...over,
});

describe('PozvonSendWriter', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        jest.spyOn(Logger.prototype, 'error').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('ведёт основную в стадию прозвона на бота и пишет след', async () => {
        const { writer, dealUpdates } = makeWriter();

        const [outcome] = await writer.send([input()], POZVON, BOT, NOW);

        const [id, fields] = dealUpdates[0];
        expect(Number(id)).toBe(224707);
        expect(fields.STAGE_ID).toBe(POZVON.stageId);
        expect(fields.CATEGORY_ID).toBe('97');
        expect(fields.ASSIGNED_BY_ID).toBe('643');
        expect(fields.UF_CRM_POZVON_AT).toBe(NOW);
        expect(fields.UF_CRM_POZVON_N).toBe(1);
        expect(outcome.dealId).toBe(224707);
    });

    it('НЕ создаёт ни задачи, ни сделки ХО, ни строк KPI', async () => {
        const { writer, taskAdd, listAdd, dealSets } = makeWriter();

        await writer.send([input()], POZVON, BOT, NOW);

        expect(taskAdd).not.toHaveBeenCalled();
        expect(listAdd).not.toHaveBeenCalled();
        // Новых сделок нет: основная у клиента уже была.
        expect(dealSets).toEqual([]);
    });

    it('счётчик следа растёт от значения в сделке', async () => {
        const { writer, dealUpdates } = makeWriter({
            currentDeal: { ID: 224707, UF_CRM_POZVON_N: '4' },
        });

        await writer.send([input()], POZVON, BOT, NOW);

        expect(dealUpdates[0][1].UF_CRM_POZVON_N).toBe(5);
    });

    it('лишние основные закрывает в «Дубль», оставляя одну', async () => {
        const { writer, dealUpdates } = makeWriter();

        const [outcome] = await writer.send(
            [input({ extraDeals: [deal(10), deal(11)] })],
            POZVON,
            BOT,
            NOW,
        );

        const closed = dealUpdates.filter(
            ([, f]) => f.STAGE_ID === 'C97:DUPLICATE',
        );
        expect(closed.map(([id]) => Number(id))).toEqual([10, 11]);
        expect(outcome.closed).toEqual([10, 11]);
        expect(outcome.note).toContain('Дубль');
    });

    it('«Дубля» нет на портале — закрывает в «Не состоялась»', async () => {
        const { writer, dealUpdates } = makeWriter({
            portal: portalModel({
                stages: [{ code: 'sales_double', bitrixId: 'APOLOGY' }],
            }),
        });

        await writer.send(
            [input({ extraDeals: [deal(10)] })],
            POZVON,
            BOT,
            NOW,
        );

        expect(dealUpdates.some(([, f]) => f.STAGE_ID === 'C97:APOLOGY')).toBe(
            true,
        );
    });

    it('открытой основной нет — создаёт новую сразу в прозвоне', async () => {
        const { writer, dealSets } = makeWriter();

        const [outcome] = await writer.send(
            [input({ baseDeal: null })],
            POZVON,
            BOT,
            NOW,
        );

        expect(dealSets).toHaveLength(1);
        expect(dealSets[0]).toMatchObject({
            CATEGORY_ID: '97',
            STAGE_ID: POZVON.stageId,
            COMPANY_ID: '77',
            ASSIGNED_BY_ID: '643',
        });
        // Название не задаём: его решают общие настройки портала.
        expect(dealSets[0].TITLE).toBeUndefined();
        expect(outcome.dealId).toBe(777);
        expect(outcome.note).toContain('создана новая');
    });

    it('компанию переводит на бота — иначе менеджер не увидит клиента', async () => {
        const { writer, companyUpdates } = makeWriter();

        await writer.send([input()], POZVON, BOT, NOW);

        expect(companyUpdates).toHaveLength(1);
        const [companyId, fields] = companyUpdates[0];
        expect(Number(companyId)).toBe(77);
        expect(fields).toMatchObject({
            ASSIGNED_BY_ID: '643',
            UF_CRM_POZVON_AT: NOW,
        });
    });

    it('сделка не записалась — компанию не трогаем и говорим об этом', async () => {
        const { writer, companyUpdates } = makeWriter({
            failDealUpdate: 224707,
        });

        const [outcome] = await writer.send([input()], POZVON, BOT, NOW);

        expect(outcome.dealId).toBe(0);
        expect(outcome.note).toContain('не удалась');
        expect(companyUpdates).toEqual([]);
    });

    it('бот не задан — ответственного не меняем, стадию двигаем', async () => {
        const { writer, dealUpdates } = makeWriter();

        await writer.send([input()], POZVON, 0, NOW);

        expect(dealUpdates[0][1].ASSIGNED_BY_ID).toBeUndefined();
        expect(dealUpdates[0][1].STAGE_ID).toBe(POZVON.stageId);
    });

    it('поля следа не установлены — пишем только стадию и бота', async () => {
        const { writer, dealUpdates } = makeWriter({
            portal: portalModel({ fields: {} }),
        });

        await writer.send([input()], POZVON, BOT, NOW);

        expect(dealUpdates[0][1]).toEqual({
            CATEGORY_ID: '97',
            STAGE_ID: POZVON.stageId,
            ASSIGNED_BY_ID: '643',
        });
    });

    it('клиент без компании и без основной — пропуск, ничего не создаём', async () => {
        const { writer, dealSets, dealUpdates } = makeWriter();

        const [outcome] = await writer.send(
            [input({ companyId: 0, baseDeal: null })],
            POZVON,
            BOT,
            NOW,
        );

        expect(dealSets).toEqual([]);
        expect(dealUpdates).toEqual([]);
        expect(outcome.dealId).toBe(0);
    });
});
