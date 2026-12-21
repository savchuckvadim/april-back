import type { BitrixService } from '@/modules/bitrix';
import type { AppCacheService } from '@lib/app-cache';
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { ETimeZone } from '@lib/shared/lib/date';
import {
    SaleSourceDealWriter,
    type SaleSourceDeal,
} from '../services/sale-source/sale-source-deal.writer';
import { pickSaleSourceDeal } from '../services/sale-source/sale-source-deal.pick';
import { SaleSourceFinanceCacheService } from '../services/sale-source/sale-source-finance-cache.service';

/**
 * Источник продажи в поле основной сделки вне отчёта («Изменить
 * признаки»): все сделки воронки «ОП Основная» среди привязок записи
 * (стадия и день закрытия в поясе портала — для выбора); одно поле прямым
 * update; затем сброс месяца «Финансов» (адрес кэша — из lib, v9).
 */
const makePortal = (
    fieldId = 'UF_CRM_OP_SALE_SOURCE',
    zone: ETimeZone = ETimeZone.EUROPE_MOSCOW,
) =>
    ({
        getDealFieldBitrixIdByCode: (code: string) =>
            code === 'op_sale_source' ? fieldId : '',
        getDealCategoryByCode: () => ({ bitrixId: 31 }),
        getTimezone: () => zone,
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

    it('день закрытия — в поясе портала, а не как в строке Битрикса', async () => {
        const all = jest.fn().mockResolvedValue([
            {
                ID: '50',
                STAGE_SEMANTIC_ID: 'S',
                CLOSEDATE: '2026-11-30T22:00:00+03:00',
            },
        ]);
        const writer = new SaleSourceDealWriter(
            { deal: { all } } as unknown as BitrixService,
            makePortal('UF_CRM_OP_SALE_SOURCE', ETimeZone.ASIA_IRKUTSK),
        );

        const [deal] = await writer.findSaleDeals(['D_50']);

        expect(deal).toMatchObject({
            closeDay: '2026-12-01',
            closeMonth: '2026-12',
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
 * Какую сделку писать (решение 21.12.2026, окончательное): кандидаты —
 * выигранные, закрытые в местный день события (нет — ±1 день); один — он;
 * несколько — по источникам записи до правки; иначе — не пишем.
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

    it('единственная выигранная в день события — она', () => {
        expect(
            pickSaleSourceDeal({
                candidates: [earlier, own],
                before: [],
                eventDay: '2026-11-15',
            }),
        ).toBe(own);
    });

    it('совпадение значения у прошлой сделки — не повод писать в неё', () => {
        expect(
            pickSaleSourceDeal({
                candidates: [earlier, own],
                before: ['sale_src_xo'],
                eventDay: '2026-11-15',
            }),
        ).toBe(own);
    });

    it('постпродажа: привязана только прошлая выигранная — null', () => {
        expect(
            pickSaleSourceDeal({
                candidates: [earlier],
                before: ['sale_src_xo'],
                eventDay: '2026-11-15',
            }),
        ).toBeNull();
    });

    it('своя сделка проиграна, прошлая выиграна — null', () => {
        expect(
            pickSaleSourceDeal({
                candidates: [earlier, deal(50, '2026-11-15', [], false)],
                before: [],
                eventDay: '2026-11-15',
            }),
        ).toBeNull();
    });

    it('две продажи в один день — по источникам до правки; не одна — null', () => {
        const first = deal(51, '2026-11-15', ['sale_src_site']);
        const second = deal(52, '2026-11-15', ['law_forum']);
        const pick = (before: string[]) =>
            pickSaleSourceDeal({
                candidates: [first, second],
                before,
                eventDay: '2026-11-15',
            });

        expect(pick(['law_forum'])).toBe(second);
        expect(pick([])).toBeNull();
        expect(pick(['sale_src_xo'])).toBeNull();
        expect(
            pickSaleSourceDeal({
                candidates: [first, deal(52, '2026-11-15', ['sale_src_site'])],
                before: ['sale_src_site'],
                eventDay: '2026-11-15',
            }),
        ).toBeNull();
    });

    it('±1 день: граница пояса около полуночи', () => {
        const pick = (closeDay: string) =>
            pickSaleSourceDeal({
                candidates: [deal(50, closeDay)],
                before: [],
                eventDay: '2026-11-30',
            })?.id ?? null;

        expect(pick('2026-12-01')).toBe(50);
        expect(pick('2026-11-29')).toBe(50);
        expect(pick('2026-12-02')).toBeNull();
    });

    it('точный день важнее соседнего', () => {
        expect(
            pickSaleSourceDeal({
                candidates: [deal(49, '2026-11-14'), own],
                before: [],
                eventDay: '2026-11-15',
            }),
        ).toBe(own);
    });

    it('нет дня события или кандидатов — null', () => {
        expect(
            pickSaleSourceDeal({
                candidates: [own],
                before: [],
                eventDay: null,
            }),
        ).toBeNull();
        expect(
            pickSaleSourceDeal({
                candidates: [],
                before: ['sale_src_site'],
                eventDay: '2026-11-15',
            }),
        ).toBeNull();
    });
});
