import type { BitrixService } from '@/modules/bitrix';
import type { AppCacheService } from '@lib/app-cache';
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import {
    SaleSourceDealWriter,
    type SaleSourceDeal,
} from '../services/sale-source/sale-source-deal.writer';
import { pickSaleSourceDeal } from '../services/sale-source/sale-source-deal.pick';
import { SaleSourceFinanceCacheService } from '../services/sale-source/sale-source-finance-cache.service';

/**
 * Источник продажи в поле основной сделки вне отчёта («Изменить
 * признаки»): все сделки воронки «ОП Основная» среди привязок записи
 * (стадия и день закрытия, как в «Финансах», — для выбора); одно поле прямым
 * update; затем сброс месяца «Финансов» (адрес кэша — из lib, v9).
 */
const makePortal = (fieldId = 'UF_CRM_OP_SALE_SOURCE') =>
    ({
        getDealFieldBitrixIdByCode: (code: string) =>
            code === 'op_sale_source' ? fieldId : '',
        getDealCategoryByCode: () => ({ bitrixId: 31 }),
    }) as unknown as PortalModel;

describe('SaleSourceDealWriter', () => {
    it('кандидаты: только D_-привязки, все основные любой стадии', async () => {
        const all = jest.fn().mockResolvedValue([
            { ID: '77', STAGE_SEMANTIC_ID: 'P', CLOSEDATE: '' },
            {
                ID: '50',
                STAGE_SEMANTIC_ID: 'S',
                CLOSEDATE: '2026-11-15T10:00:00+03:00',
                UF_CRM_OP_SALE_SOURCE: 'law_forum, sale_src_site',
            },
        ]);
        const writer = new SaleSourceDealWriter(
            { deal: { all } } as unknown as BitrixService,
            makePortal(),
        );

        const deals = await writer.findSaleDeals([
            'CO_700',
            'D_77',
            'D_50',
            'L_3',
        ]);

        expect(all).toHaveBeenCalledWith(
            { '=ID': ['77', '50'], CATEGORY_ID: '31' },
            ['ID', 'CLOSEDATE', 'STAGE_SEMANTIC_ID', 'UF_CRM_OP_SALE_SOURCE'],
        );
        expect(deals).toEqual([
            {
                id: 77,
                won: false,
                closeMonth: null,
                closeDay: null,
                current: [],
            },
            {
                id: 50,
                won: true,
                closeMonth: '2026-11',
                closeDay: '2026-11-15',
                current: ['law_forum', 'sale_src_site'],
            },
        ]);
    });

    it('день и месяц закрытия — дата в начале CLOSEDATE, как в «Финансах», без перевода в пояс', async () => {
        const all = jest.fn().mockResolvedValue([
            {
                ID: '50',
                STAGE_SEMANTIC_ID: 'S',
                CLOSEDATE: '2026-11-30T22:00:00+03:00',
            },
        ]);
        const writer = new SaleSourceDealWriter(
            { deal: { all } } as unknown as BitrixService,
            makePortal(),
        );

        const [deal] = await writer.findSaleDeals(['D_50']);

        expect(deal).toMatchObject({
            closeDay: '2026-11-30',
            closeMonth: '2026-11',
        });
    });

    it('без привязок к сделкам — запроса нет', async () => {
        const all = jest.fn();
        const writer = new SaleSourceDealWriter(
            { deal: { all } } as unknown as BitrixService,
            makePortal(),
        );

        expect(await writer.findSaleDeals(['CO_700'])).toEqual([]);
        expect(all).not.toHaveBeenCalled();
    });

    it('запись одним полем: коды через запятую; пусто — очистка; поля нет — без запроса', async () => {
        const update = jest.fn().mockResolvedValue(true);
        const bitrix = { deal: { update } } as unknown as BitrixService;
        const writer = new SaleSourceDealWriter(bitrix, makePortal());

        expect(await writer.write(50, ['law_forum', 'sale_src_xo'])).toBe(true);
        expect(await writer.write(50, [])).toBe(true);
        expect(update.mock.calls).toEqual([
            [50, { UF_CRM_OP_SALE_SOURCE: 'law_forum,sale_src_xo' }],
            [50, { UF_CRM_OP_SALE_SOURCE: '' }],
        ]);
        const noField = new SaleSourceDealWriter(bitrix, makePortal(''));
        expect(noField.hasField).toBe(false);
        expect(await noField.write(50, ['sale_src_xo'])).toBe(false);
        expect(update).toHaveBeenCalledTimes(2);
    });
});

describe('SaleSourceFinanceCacheService', () => {
    it('сбрасывает месяц закрытия и итоги закрытых продаж домена', async () => {
        const reset = jest.fn().mockResolvedValue({});
        await new SaleSourceFinanceCacheService({
            reset,
        } as unknown as AppCacheService).resetMonth('d.bitrix24.ru', '2026-11');

        expect(reset.mock.calls).toEqual([
            [
                {
                    app: 'sales-finance:v9',
                    domain: 'd.bitrix24.ru',
                    keyPrefix: 'closed:month:2026-11',
                },
            ],
            [
                {
                    app: 'sales-finance:v9',
                    domain: 'd.bitrix24.ru',
                    keyPrefix: 'closed:result:',
                },
            ],
        ]);
    });

    it('сбой кэша — без исключения', async () => {
        await expect(
            new SaleSourceFinanceCacheService({
                reset: jest.fn().mockRejectedValue(new Error('down')),
            } as unknown as AppCacheService).resetMonth('d', null),
        ).resolves.toBeUndefined();
    });
});

/**
 * Какую сделку писать (решение 21.12.2026, окончательное): выигранные,
 * закрытые в местный день события; в этот день есть основная, но не
 * выигранная — не пишем; сделок дня нет — ±1 день (сдвиг пояса), с
 * обязательным совпадением источников до правки; наборы — без порядка.
 */
describe('pickSaleSourceDeal', () => {
    const deal = (
        id: number,
        closeDay: string,
        current: string[] = [],
        won = true,
    ): SaleSourceDeal => ({
        id,
        won,
        closeDay,
        closeMonth: closeDay.slice(0, 7),
        current,
    });
    const earlier = deal(40, '2026-03-10', ['sale_src_xo']);
    const own = deal(50, '2026-11-15', ['sale_src_site']);
    const pickOn = (
        candidates: SaleSourceDeal[],
        before: string[] = [],
        eventDay: string | null = '2026-11-15',
    ) => pickSaleSourceDeal({ candidates, before, eventDay });

    it('единственная выигранная в день события — она', () => {
        expect(pickOn([earlier, own])).toBe(own);
    });

    it('совпадение значения у прошлой сделки — не повод писать в неё', () => {
        expect(pickOn([earlier, own], ['sale_src_xo'])).toBe(own);
    });

    it('постпродажа: привязана только прошлая выигранная — null', () => {
        expect(pickOn([earlier], ['sale_src_xo'])).toBeNull();
    });

    it('своя сделка в день события проиграна или в работе — null, соседний день не смотрим', () => {
        const dayBefore = deal(49, '2026-11-14', ['sale_src_site']);

        expect(
            pickOn(
                [dayBefore, deal(50, '2026-11-15', [], false)],
                ['sale_src_site'],
            ),
        ).toBeNull();
        expect(
            pickOn([dayBefore, deal(50, '2026-11-15', [], false)]),
        ).toBeNull();
        expect(pickOn([earlier, deal(50, '2026-11-15', [], false)])).toBeNull();
    });

    it('две продажи в один день — по источникам до правки; не одна — null', () => {
        const first = deal(51, '2026-11-15', ['sale_src_site']);
        const second = deal(52, '2026-11-15', ['law_forum']);

        expect(pickOn([first, second], ['law_forum'])).toBe(second);
        expect(pickOn([first, second])).toBeNull();
        expect(pickOn([first, second], ['sale_src_xo'])).toBeNull();
        expect(
            pickOn(
                [first, deal(52, '2026-11-15', ['sale_src_site'])],
                ['sale_src_site'],
            ),
        ).toBeNull();
    });

    it('каталог переставили — наборы сравниваются без порядка', () => {
        const first = deal(51, '2026-11-15', ['sale_src_xo']);
        const second = deal(52, '2026-11-15', ['law_forum', 'sale_src_site']);

        expect(pickOn([first, second], ['sale_src_site', 'law_forum'])).toBe(
            second,
        );
    });

    it('±1 день без источников до правки: граница пояса около полуночи', () => {
        const pick = (closeDay: string) =>
            pickOn([deal(50, closeDay)], [], '2026-11-30')?.id ?? null;

        expect(pick('2026-12-01')).toBe(50);
        expect(pick('2026-11-29')).toBe(50);
        expect(pick('2026-12-02')).toBeNull();
    });

    it('±1 день с источниками до правки — только сделка с ними, даже единственная', () => {
        const dayAfter = deal(50, '2026-11-16', ['sale_src_xo']);

        expect(pickOn([dayAfter], ['sale_src_site'])).toBeNull();
        expect(pickOn([dayAfter], ['sale_src_xo'])).toBe(dayAfter);
    });

    it('точный день важнее соседнего', () => {
        expect(pickOn([deal(49, '2026-11-14'), own])).toBe(own);
    });

    it('нет дня события или кандидатов — null', () => {
        expect(pickOn([own], [], null)).toBeNull();
        expect(pickOn([], ['sale_src_site'])).toBeNull();
    });
});
