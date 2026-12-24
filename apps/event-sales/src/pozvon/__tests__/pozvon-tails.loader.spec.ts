import { Logger } from '@nestjs/common';
import { PozvonTailClient } from '../lib/pozvon-tails';
import { PozvonTailsLoader } from '../services/pozvon-tails.loader';
import { FakeBitrixOptions, fakeBitrix, FakeRow } from './fixtures/fake-bitrix';
import {
    CALL_GROUP_ID,
    fakePortal,
    PRES_SMART,
    ZPR_SMART,
} from './fixtures/fake-portal';

/**
 * Чтение хвостов: что прозвон считает открытой смежной работой клиента и
 * чья она. Ошибка здесь стоит дорого в обе стороны: лишнее закроет чужую
 * работу, пропущенное оставит менеджеру живую задачу по клиенту, которого
 * уже обзванивает робот.
 */
const client = (over: Partial<PozvonTailClient> = {}): PozvonTailClient => ({
    key: 'company:77',
    companyId: 77,
    baseDealIds: [10],
    ...over,
});

const deal = (ID: number, over: FakeRow = {}): FakeRow => ({
    ID,
    COMPANY_ID: '77',
    CATEGORY_ID: '103',
    STAGE_ID: 'C103:PLAN',
    ASSIGNED_BY_ID: '5',
    ...over,
});
const task = (ID: number, binding: string, over: FakeRow = {}): FakeRow => ({
    ID,
    STATUS: '2',
    GROUP_ID: CALL_GROUP_ID,
    RESPONSIBLE_ID: '5',
    UF_CRM_TASK: [binding],
    ...over,
});

const make = (data: FakeBitrixOptions) => {
    const fake = fakeBitrix(data);
    return {
        fake,
        loader: new PozvonTailsLoader(fake.bitrix, fakePortal(), 'gsr', [
            PRES_SMART,
            ZPR_SMART,
        ]),
    };
};

describe('PozvonTailsLoader', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('случай 24.12 (gsr, 95857): ТМЦ, презентация, ХО, задача и элементы — всё найдено', async () => {
        const { loader } = make({
            deals: [
                deal(20),
                deal(21, { CATEGORY_ID: '101', STAGE_ID: 'C101:PLAN' }),
                deal(22, { CATEGORY_ID: '99', STAGE_ID: 'C99:PLAN' }),
            ],
            tasks: [task(300, 'CO_77'), task(301, 'D_10'), task(302, 'D_21')],
            items: [
                {
                    id: 5,
                    entityTypeId: 1074,
                    stageId: 'DT1074_39:PLAN',
                    assignedById: 187,
                    ufCrm8PresBaseDeal: 'D_10',
                },
                {
                    id: 6,
                    entityTypeId: 1070,
                    stageId: 'DT1070_37:PLAN',
                    assignedById: 187,
                    ufCrm7ZprCompany: 'CO_77',
                },
            ],
        });
        const tails = (await loader.load([client()])).get('company:77');
        expect(tails?.deals.map(item => item.dealId).sort()).toEqual([
            20, 21, 22,
        ]);
        expect(tails?.tasks).toEqual([
            { taskId: 300, responsibleId: 5 },
            { taskId: 301, responsibleId: 5 },
            { taskId: 302, responsibleId: 5 },
        ]);
        expect(tails?.elements).toEqual([
            { smart: 'pres', itemId: 5, responsibleId: 187 },
            { smart: 'zpr', itemId: 6, responsibleId: 187 },
        ]);
    });

    it('основную, закрытые сделки, чужую группу и завершённые задачи не берёт', async () => {
        const { loader } = make({
            deals: [
                deal(10, { CATEGORY_ID: '97', STAGE_ID: 'C97:PREPARATION' }),
                deal(23, { STAGE_ID: 'C103:APOLOGY', CLOSED: 'Y' }),
                // «Не состоялась» нашей модели, хотя Битрикс не считает её закрытой.
                deal(24, { STAGE_ID: 'C103:APOLOGY' }),
            ],
            tasks: [
                task(303, 'CO_77', { STATUS: '5' }),
                task(304, 'CO_77', { GROUP_ID: 9 }),
            ],
            items: [
                {
                    id: 7,
                    entityTypeId: 1074,
                    stageId: 'DT1074_39:SUCCESS',
                    ufCrm8PresCompany: 'CO_77',
                },
            ],
        });
        expect((await loader.load([client()])).get('company:77')).toEqual({
            deals: [],
            tasks: [],
            elements: [],
        });
    });

    it('стадии вне нашей модели — открытая работа, если Битрикс сделку не закрыл', async () => {
        const { loader } = make({
            deals: [deal(25, { STAGE_ID: 'C103:UC_CUSTOM' })],
        });
        const tails = (await loader.load([client()])).get('company:77');
        expect(tails?.deals.map(item => item.dealId)).toEqual([25]);
    });

    it('раскладывает хвосты по своим клиентам, чужих не трогает', async () => {
        const { loader } = make({
            deals: [deal(20), deal(30, { COMPANY_ID: '78' })],
            tasks: [task(300, 'CO_78'), task(301, 'CO_99')],
            items: [
                {
                    id: 8,
                    entityTypeId: 1074,
                    stageId: 'DT1074_39:PLAN',
                    // Элемент ссылается на спутник, а не на компанию.
                    ufCrm8PresTmcDeal: 'D_30',
                },
                {
                    id: 9,
                    entityTypeId: 1074,
                    stageId: 'DT1074_39:PLAN',
                    ufCrm8PresCompany: 'CO_99',
                },
            ],
        });
        const tails = await loader.load([
            client(),
            client({ key: 'company:78', companyId: 78, baseDealIds: [11] }),
        ]);
        expect(tails.get('company:77')).toMatchObject({
            deals: [{ dealId: 20 }],
            tasks: [],
            elements: [],
        });
        expect(tails.get('company:78')).toMatchObject({
            deals: [{ dealId: 30 }],
            tasks: [{ taskId: 300 }],
            elements: [{ itemId: 8 }],
        });
    });

    it('клиент без компании: спутники — по ссылке на его основную', async () => {
        const { loader } = make({
            deals: [
                deal(26, { COMPANY_ID: '0', UF_CRM_TO_BASE_SALES: 15 }),
                deal(27, { COMPANY_ID: '0', UF_CRM_TO_BASE_SALES: 16 }),
            ],
            tasks: [task(305, 'D_26')],
        });
        const tails = await loader.load([
            client({ key: 'deal:15', companyId: 0, baseDealIds: [15] }),
        ]);
        expect(tails.get('deal:15')).toMatchObject({
            deals: [{ dealId: 26 }],
            tasks: [{ taskId: 305 }],
        });
    });

    it('сто клиентов читаются пакетами, а не по одному', async () => {
        const clients = Array.from({ length: 100 }, (_, i) =>
            client({
                key: `company:${i + 1}`,
                companyId: i + 1,
                baseDealIds: [1000 + i],
            }),
        );
        const { fake, loader } = make({});
        await loader.load(clients);
        // Сделки — два чтения, смарты — по одному, задачи — один вызов пакетов.
        expect(fake.counters.reads).toBe(4);
        expect(fake.counters.batchCalls).toBe(1);
    });
    it('задач больше страницы — дочитываются все, а не первые 50', async () => {
        const { loader } = make({
            tasks: Array.from({ length: 70 }, (_, i) => task(400 + i, 'CO_77')),
        });
        const tails = (await loader.load([client()])).get('company:77');
        expect(tails?.tasks).toHaveLength(70);
    });

    it('задачи не прочитались — исключение: закрывать вслепую нельзя', async () => {
        const { loader } = make({ failTaskList: true });
        await expect(loader.load([client()])).rejects.toThrow(
            'Задачи клиентов прозвона не прочитаны',
        );
    });

    it('клиентов нет — Битрикс не трогаем', async () => {
        const { fake, loader } = make({});
        expect((await loader.load([])).size).toBe(0);
        expect(fake.counters).toMatchObject({ reads: 0, batchCalls: 0 });
    });
});
