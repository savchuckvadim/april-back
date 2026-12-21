import type { BitrixService } from '@/modules/bitrix';
import type { AppCacheService } from '@lib/app-cache';
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { SaleSourceDealWriter } from '../services/sale-source/sale-source-deal.writer';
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
    it('основная сделка: только D_-привязки, выигранная — первой', async () => {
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

        const deal = await writer.findBaseDeal([
            'CO_700',
            'D_77',
            'D_50',
            'L_3',
        ]);

        expect(all).toHaveBeenCalledWith(
            { '=ID': ['77', '50'], CATEGORY_ID: '31' },
            ['ID', 'CLOSEDATE', 'STAGE_SEMANTIC_ID', 'UF_CRM_OP_SALE_SOURCE'],
        );
        expect(deal).toEqual({
            id: 50,
            closeMonth: '2026-11',
            current: ['law_forum', 'sale_src_site'],
        });
    });

    it('без привязок к сделкам — запроса нет', async () => {
        const all = jest.fn();
        const writer = new SaleSourceDealWriter(
            { deal: { all } } as unknown as BitrixService,
            makePortal(),
        );

        expect(await writer.findBaseDeal(['CO_700'])).toBeNull();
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
