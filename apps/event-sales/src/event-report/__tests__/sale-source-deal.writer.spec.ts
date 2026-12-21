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
 * признаки»): сделка — среди привязок записи, воронка «ОП Основная»,
 * выигранная первой; одно поле прямым update; затем сброс месяца
 * «Финансов» (адрес кэша — из lib, v9).
 */
const makePortal = (fieldId = 'UF_CRM_OP_SALE_SOURCE') =>
    ({
        getDealFieldBitrixIdByCode: (code: string) =>
            code === 'op_sale_source' ? fieldId : '',
        getDealCategoryByCode: () => ({ bitrixId: 31 }),
    }) as unknown as PortalModel;

describe('SaleSourceDealWriter', () => {
    it('кандидаты: только D_-привязки и только выигранные основные', async () => {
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
                id: 50,
                closeMonth: '2026-11',
                closeDay: '2026-11-15',
                current: ['law_forum', 'sale_src_site'],
            },
        ]);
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
 * Какую сделку писать (решение 21.12.2026): никогда не угадывать — у
 * повторной продажи к записи привязаны две выигранные основные.
 */
describe('pickSaleSourceDeal', () => {
    const deal = (
        id: number,
        closeDay: string,
        current: string[] = [],
    ): SaleSourceDeal => ({
        id,
        closeDay,
        closeMonth: closeDay.slice(0, 7),
        current,
    });
    const earlier = deal(40, '2026-03-10', ['sale_src_xo']);
    const current = deal(50, '2026-11-15', ['sale_src_site']);

    it('1) сделка, в которой лежат источники записи до правки', () => {
        expect(
            pickSaleSourceDeal({
                candidates: [earlier, current],
                before: ['sale_src_site'],
                eventDay: '2026-03-10',
            }),
        ).toBe(current);
    });

    it('2) иначе — единственная закрытая в день события', () => {
        expect(
            pickSaleSourceDeal({
                candidates: [earlier, deal(50, '2026-11-15')],
                before: [],
                eventDay: '2026-11-15',
            })?.id,
        ).toBe(50);
    });

    it('3) иначе — единственная вообще', () => {
        expect(
            pickSaleSourceDeal({
                candidates: [earlier],
                before: ['sale_src_site'],
                eventDay: null,
            }),
        ).toBe(earlier);
    });

    it('несколько без признака или ни одной — null, не пишем в прошлую продажу', () => {
        expect(
            pickSaleSourceDeal({
                candidates: [deal(40, '2026-11-15'), deal(50, '2026-11-15')],
                before: [],
                eventDay: '2026-11-15',
            }),
        ).toBeNull();
        expect(
            pickSaleSourceDeal({
                candidates: [earlier, current],
                before: ['law_forum'],
                eventDay: '2026-12-01',
            }),
        ).toBeNull();
        expect(
            pickSaleSourceDeal({ candidates: [], before: [], eventDay: null }),
        ).toBeNull();
    });
});
