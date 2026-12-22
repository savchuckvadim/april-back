import { Logger } from '@nestjs/common';
import { BitrixService, IBXDeal } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import {
    PozvonClient,
    PozvonPlanService,
} from '../services/pozvon/pozvon-plan.service';
import { ColdPozvonOptions } from '../lib/cold-pozvon';

/**
 * Разбор прозвона — первый шаг прогона. Ничего не пишет, но именно он
 * решает судьбу полутора сотен сделок, поэтому проверяем счётчики и то,
 * что исключённые стадии не трогаются вовсе.
 */

const POZVON = 'C97:UC_YJOC8K';
const DOZVON = 'C97:UC_8144OL';
const NOT_TOUCH = 'C97:UC_EEKDAI';

const options = (over?: Partial<ColdPozvonOptions>): ColdPozvonOptions => ({
    stage: { categoryId: '97', stageId: POZVON },
    restartStage: { categoryId: '97', stageId: DOZVON },
    skipStages: new Set([NOT_TOUCH]),
    ...over,
});

const client = (
    companyId: number,
    deals: ReadonlyArray<[number, string]>,
): PozvonClient => ({
    companyId,
    openBaseDeals: deals.map(([dealId, stageId]) => ({
        dealId,
        stageId,
        responsibleId: 643,
    })),
});

const makeService = (deals: Partial<IBXDeal>[] = []) => {
    const all = jest.fn<Promise<Partial<IBXDeal>[]>, [unknown, unknown]>(() =>
        Promise.resolve(deals),
    );
    const get = jest.fn();
    const bitrix = { deal: { all, get } } as unknown as BitrixService;
    const portal = {
        getDealCategoryByCode: () => ({ bitrixId: '97', stages: [] }),
    } as unknown as PortalModel;
    return { service: new PozvonPlanService(bitrix, portal), all, get };
};

describe('PozvonPlanService.plan', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('считает отправки, перезапуски и пропуски', () => {
        const { service } = makeService();

        const plan = service.plan(
            [
                client(1, [[10, 'C97:COLD']]),
                client(2, [[20, POZVON]]),
                client(3, [[30, NOT_TOUCH]]),
                client(4, []),
            ],
            options(),
        );

        expect(plan.toSend).toBe(2); // холодная и клиент без сделок
        expect(plan.toRestart).toBe(1);
        expect(plan.skipped).toBe(1);
    });

    it('у исключённого клиента лишние сделки не собираются', () => {
        const { service } = makeService();

        const plan = service.plan(
            [
                client(1, [
                    [10, NOT_TOUCH],
                    [11, 'C97:COLD'],
                ]),
            ],
            options(),
        );

        expect(plan.items[0].action).toBe('skip');
        expect(plan.items[0].extraDeals).toEqual([]);
        expect(plan.items[0].note).toContain('исключени');
    });

    it('в работе остаётся самая свежая, остальные — в «Дубль»', () => {
        const { service } = makeService();

        const plan = service.plan(
            [
                client(1, [
                    [10, 'C97:COLD'],
                    [42, 'C97:WARM'],
                    [7, 'C97:NEW'],
                ]),
            ],
            options(),
        );

        expect(plan.items[0].baseDeal?.dealId).toBe(42);
        expect(
            plan.items[0].extraDeals.map(d => d.dealId).sort((a, b) => a - b),
        ).toEqual([7, 10]);
        expect(plan.items[0].note).toContain('Дубль');
    });

    it('клиент без открытой основной — отправка с созданием новой', () => {
        const { service } = makeService();

        const plan = service.plan([client(5, [])], options());

        expect(plan.items[0].action).toBe('send');
        expect(plan.items[0].baseDeal).toBeNull();
        expect(plan.items[0].note).toContain('будет создана новая');
    });

    it('строки разбора отдаются без объектов сделок', () => {
        const { service } = makeService();
        const plan = service.plan(
            [
                client(1, [
                    [10, POZVON],
                    [11, 'C97:COLD'],
                ]),
            ],
            options(),
        );

        const rows = PozvonPlanService.toRows(plan.items);
        expect(rows).toHaveLength(1);
        const [row] = rows;
        expect(row.companyId).toBe(1);
        expect(row.baseDealId).toBe(11);
        expect(row.action).toBe('restart');
        expect(row.extraDealIds).toEqual([10]);
        expect(row.note).toContain('перезапуск');
    });
});

describe('PozvonPlanService.loadClients', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    /*
     * Пачка читает ДВЕ стадии: «Прозвон» и промежуточный «Дозвон» — в нём
     * робот дозвонился, но клиента могли не взять неделями (решение
     * 22.12.2026). Отсюда три вызова: стадия, стадия, затем основные
     * найденных компаний.
     */
    it('пачка: читает обе стадии прозвона, затем основные их компаний', async () => {
        const { service, all } = makeService([
            {
                ID: 20,
                STAGE_ID: POZVON,
                COMPANY_ID: '77',
                ASSIGNED_BY_ID: '643',
            },
        ]);

        const clients = await service.loadClients(options(), {});

        expect(all).toHaveBeenCalledTimes(3);
        const first = all.mock.calls[0][0] as Record<string, unknown>;
        const second = all.mock.calls[1][0] as Record<string, unknown>;
        expect(first.STAGE_ID).toBe(POZVON);
        expect(first.CLOSED).toBe('N');
        expect(second.STAGE_ID).toBe(DOZVON);
        expect(second.CLOSED).toBe('N');
        expect(clients.map(c => c.companyId)).toEqual([77]);
    });

    it('промежуточная стадия не задана — читается только стадия прозвона', async () => {
        const { service, all } = makeService([
            {
                ID: 21,
                STAGE_ID: POZVON,
                COMPANY_ID: '78',
                ASSIGNED_BY_ID: '643',
            },
        ]);

        await service.loadClients(options({ restartStage: null }), {});

        // Одна стадия + одно чтение основных по компаниям.
        expect(all).toHaveBeenCalledTimes(2);
        expect((all.mock.calls[0][0] as Record<string, unknown>).STAGE_ID).toBe(
            POZVON,
        );
    });

    it('прозвон выключен (стадии нет) — пачка пустая, Битрикс не дёргается', async () => {
        const { service, all } = makeService();

        const clients = await service.loadClients(options({ stage: null }), {});

        expect(clients).toEqual([]);
        expect(all).not.toHaveBeenCalled();
    });

    it('один клиент по компании — стадия прозвона не читается', async () => {
        const { service, all } = makeService([
            {
                ID: 30,
                STAGE_ID: 'C97:COLD',
                COMPANY_ID: '88',
                ASSIGNED_BY_ID: '643',
            },
        ]);

        const clients = await service.loadClients(options(), {
            companyId: 88,
        });

        expect(all).toHaveBeenCalledTimes(1);
        expect(clients).toEqual([
            {
                companyId: 88,
                openBaseDeals: [
                    { dealId: 30, stageId: 'C97:COLD', responsibleId: 643 },
                ],
            },
        ]);
    });

    it('компания без открытых основных остаётся в пачке — заведём новую', async () => {
        const { service } = makeService([]);

        const clients = await service.loadClients(options(), {
            companyId: 99,
        });

        expect(clients).toEqual([{ companyId: 99, openBaseDeals: [] }]);
    });

    it('воронки нет на портале — ошибка конфигурации, а не пустая пачка', async () => {
        const all = jest.fn();
        const bitrix = {
            deal: { all, get: jest.fn() },
        } as unknown as BitrixService;
        const portal = {
            getDealCategoryByCode: () => undefined,
        } as unknown as PortalModel;
        const service = new PozvonPlanService(bitrix, portal);

        await expect(service.loadClients(options(), {})).rejects.toThrow(
            /ОП Основная/,
        );
        expect(all).not.toHaveBeenCalled();
    });
});
