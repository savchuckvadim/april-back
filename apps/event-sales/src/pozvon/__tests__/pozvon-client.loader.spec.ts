import { Logger } from '@nestjs/common';
import { BitrixService, IBXDeal } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PozvonOptions } from '../lib/pozvon-options';
import { PozvonClientLoader } from '../services/pozvon-client.loader';

/**
 * Чтение клиентов прозвона: какие стадии читает «перезапустить всех» и как
 * цели запуска (компания, сделка) превращаются в клиентов.
 */

const POZVON = 'C97:UC_YJOC8K';
const DOZVON = 'C97:UC_8144OL';

const options = (over?: Partial<PozvonOptions>): PozvonOptions => ({
    stage: { categoryId: '97', stageId: POZVON },
    restartStage: { categoryId: '97', stageId: DOZVON },
    skipStages: new Set(),
    ...over,
});

type AllFn = jest.Mock<
    Promise<Partial<IBXDeal>[]>,
    [Record<string, unknown>, unknown]
>;

const makeLoader = (
    respond: (filter: Record<string, unknown>) => Partial<IBXDeal>[],
) => {
    const all: AllFn = jest.fn((...args: [Record<string, unknown>, unknown]) =>
        Promise.resolve(respond(args[0])),
    );
    const bitrix = { deal: { all } } as unknown as BitrixService;
    const portal = {
        getDealCategoryByCode: () => ({ bitrixId: '97', stages: [] }),
    } as unknown as PortalModel;
    return {
        loader: new PozvonClientLoader(bitrix, portal, 'gsr.bitrix24.ru'),
        all,
    };
};

describe('PozvonClientLoader', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('«перезапустить всех»: читает обе стадии и отдаёт компании и сделки без компании', async () => {
        const { loader, all } = makeLoader(filter =>
            filter.STAGE_ID === POZVON
                ? [
                      { ID: 20, COMPANY_ID: '77' },
                      { ID: 21, COMPANY_ID: '77' },
                  ]
                : [{ ID: 30, COMPANY_ID: '0' }],
        );
        const targets = await loader.restartAllTargets(options());
        expect(all).toHaveBeenCalledTimes(2);
        expect(all.mock.calls.map(call => call[0].STAGE_ID)).toEqual([
            POZVON,
            DOZVON,
        ]);
        expect(all.mock.calls.every(call => call[0].CLOSED === 'N')).toBe(true);
        expect(targets).toEqual([{ companyId: 77 }, { dealId: 30 }]);
    });

    it('промежуточная стадия не задана — читается только стадия прозвона', async () => {
        const { loader, all } = makeLoader(() => []);
        await loader.restartAllTargets(options({ restartStage: null }));
        expect(all).toHaveBeenCalledTimes(1);
    });

    it('прозвон выключен — пачка пустая, Битрикс не дёргается', async () => {
        const { loader, all } = makeLoader(() => []);
        expect(
            await loader.restartAllTargets(options({ stage: null })),
        ).toEqual([]);
        expect(all).not.toHaveBeenCalled();
    });

    it('цель-компания: клиент со всеми её открытыми основными, без основных — пустой список', async () => {
        const { loader, all } = makeLoader(() => [
            {
                ID: 30,
                STAGE_ID: 'C97:COLD',
                COMPANY_ID: '88',
                ASSIGNED_BY_ID: '643',
            },
        ]);
        const result = await loader.load([
            { companyId: 88 },
            { companyId: 99 },
        ]);
        expect(all).toHaveBeenCalledTimes(1);
        expect(result.clients).toEqual([
            {
                key: 'company:88',
                companyId: 88,
                openBaseDeals: [
                    { dealId: 30, stageId: 'C97:COLD', responsibleId: 643 },
                ],
            },
            { key: 'company:99', companyId: 99, openBaseDeals: [] },
        ]);
        expect(result.clientKeyOf.get('company:99')).toBe('company:99');
    });

    it('цель-сделка ведёт к своей компании', async () => {
        const { loader } = makeLoader(filter =>
            '=ID' in filter
                ? [
                      {
                          ID: 500,
                          COMPANY_ID: '77',
                          CATEGORY_ID: '0',
                          STAGE_ID: 'NEW',
                          CLOSED: 'N',
                      },
                  ]
                : [
                      {
                          ID: 41,
                          STAGE_ID: POZVON,
                          COMPANY_ID: '77',
                          ASSIGNED_BY_ID: '643',
                      },
                  ],
        );
        const result = await loader.load([{ dealId: 500 }]);
        expect(result.clientKeyOf.get('deal:500')).toBe('company:77');
        expect(result.clients.map(c => c.key)).toEqual(['company:77']);
    });

    it('сделка без компании из «Продаж» не берётся — прозвон её не трогает', async () => {
        // До 23.12.2026 такую сделку прозвон увёл бы в свою стадию.
        const { loader } = makeLoader(() => [
            {
                ID: 600,
                COMPANY_ID: '0',
                CATEGORY_ID: '0',
                STAGE_ID: 'NEW',
                CLOSED: 'N',
            },
        ]);
        const result = await loader.load([{ dealId: 600 }]);
        expect(result.clients).toEqual([]);
        expect(result.ignored).toEqual([
            {
                targetKey: 'deal:600',
                reason: expect.stringContaining(
                    'не из «ОП Основная»',
                ) as string,
            },
        ]);
    });

    it('сделка без компании из «ОП Основная» — отдельный клиент, не сливается с другими', async () => {
        const { loader } = makeLoader(() => [
            {
                ID: 601,
                COMPANY_ID: '0',
                CATEGORY_ID: '97',
                STAGE_ID: 'C97:COLD',
                CLOSED: 'N',
            },
            {
                ID: 602,
                COMPANY_ID: '0',
                CATEGORY_ID: '97',
                STAGE_ID: POZVON,
                CLOSED: 'N',
            },
        ]);
        const result = await loader.load([{ dealId: 601 }, { dealId: 602 }]);
        expect(
            result.clients.map(c => [
                c.key,
                c.openBaseDeals.map(d => d.dealId),
            ]),
        ).toEqual([
            ['deal:601', [601]],
            ['deal:602', [602]],
        ]);
    });

    it('воронки нет на портале — ошибка конфигурации, а не пустая пачка', async () => {
        const all = jest.fn();
        const bitrix = { deal: { all } } as unknown as BitrixService;
        const portal = {
            getDealCategoryByCode: () => undefined,
        } as unknown as PortalModel;
        const loader = new PozvonClientLoader(
            bitrix,
            portal,
            'gsr.bitrix24.ru',
        );
        await expect(loader.load([{ companyId: 1 }])).rejects.toThrow(
            /ОП Основная/,
        );
        expect(all).not.toHaveBeenCalled();
    });
});
