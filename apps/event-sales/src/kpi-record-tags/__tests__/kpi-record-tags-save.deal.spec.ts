import { saveDto, setupSave } from './kpi-record-tags-save.fixture';

/**
 * «Изменить признаки» у «Продажи»: в какую сделку пишутся источники
 * (решение 21.12.2026, окончательное). Кандидаты — выигранные основные,
 * закрытые в местный день события записи (15.11.2026, портал — Москва),
 * нет таких — ±1 день; один — пишем; несколько — по источникам до правки;
 * иначе сделку не трогаем: подсказка и журнал «ambiguous».
 */
const deal = (
    ID: string,
    CLOSEDATE: string,
    UF_CRM_OP_SALE_SOURCE = '',
    STAGE_SEMANTIC_ID = 'S',
) => ({ ID, CLOSEDATE, STAGE_SEMANTIC_ID, UF_CRM_OP_SALE_SOURCE });

/** Прошлая продажа клиента: выиграна в марте. */
const EARLIER_SALE = '2026-03-10T10:00:00+03:00';
const EVENT_DAY_SALE = '2026-11-15T10:00:00+03:00';

const AMBIGUOUS_NOTICE =
    'Источник продажи в сделке не обновлён: не удалось однозначно определить сделку продажи';

type SaveContext = ReturnType<typeof setupSave>;

function expectAmbiguous(
    ctx: SaveContext,
    response: { saleSourceDealId: number | null; notice: string | null },
): void {
    expect(ctx.dealUpdates).toEqual([]);
    expect(ctx.financeCache.resetMonth).not.toHaveBeenCalled();
    expect(response.saleSourceDealId).toBeNull();
    expect(response.notice).toContain(AMBIGUOUS_NOTICE);
    const [, , entry] = ctx.journal.append.mock.calls[0] as [
        string,
        string,
        { dealSync: string },
    ];
    expect(entry.dealSync).toBe('ambiguous');
}

describe('KpiRecordTagsSaveUseCase: сделка источника продажи', () => {
    it('прошлая продажа другого дня не трогается — пишем сделку дня события', async () => {
        const ctx = setupSave({
            deals: [deal('40', EARLIER_SALE), deal('50', EVENT_DAY_SALE)],
        });

        await ctx.useCase.save(saveDto());

        expect(ctx.dealUpdates).toEqual([
            [50, { UF_CRM_OP_SALE_SOURCE: 'sale_src_xo' }],
        ]);
    });

    it('постпродажа: привязана только прошлая выигранная — не пишем, даже если значение совпало', async () => {
        const ctx = setupSave({
            deals: [deal('40', EARLIER_SALE, 'sale_src_site')],
        });

        expectAmbiguous(ctx, await ctx.useCase.save(saveDto()));
    });

    it('своя сделка проиграна, прошлая выиграна — не пишем', async () => {
        const ctx = setupSave({
            deals: [
                deal('40', EARLIER_SALE, 'sale_src_site'),
                deal('50', EVENT_DAY_SALE, 'sale_src_site', 'F'),
            ],
        });

        expectAmbiguous(ctx, await ctx.useCase.save(saveDto()));
    });

    it('повтор после сбоя записи в сделку: прошлая уже с новым значением — пишем свою сделку дня', async () => {
        const ctx = setupSave({
            kpiTags: { '1': 'vip', '2': 'sale_src_xo', '3': 'taken_to_work' },
            deals: [
                deal('40', EARLIER_SALE, 'sale_src_xo'),
                deal('50', EVENT_DAY_SALE, 'sale_src_site'),
            ],
        });

        const response = await ctx.useCase.save(saveDto());

        expect(ctx.dealUpdates).toEqual([
            [50, { UF_CRM_OP_SALE_SOURCE: 'sale_src_xo' }],
        ]);
        expect(response.saleSourceDealId).toBe(50);
    });

    it('две продажи в один день — пишем ту, где лежат источники записи до правки', async () => {
        const ctx = setupSave({
            deals: [
                deal(
                    '40',
                    '2026-11-15T09:00:00+03:00',
                    'sale_src_xo,sale_src_site',
                ),
                deal('50', EVENT_DAY_SALE, 'sale_src_site'),
            ],
        });

        await ctx.useCase.save(saveDto());

        expect(ctx.dealUpdates).toEqual([
            [50, { UF_CRM_OP_SALE_SOURCE: 'sale_src_xo' }],
        ]);
    });

    it('две продажи в один день без своего значения — не пишем, подсказка и журнал', async () => {
        const ctx = setupSave({
            deals: [deal('40', EVENT_DAY_SALE), deal('50', EVENT_DAY_SALE)],
        });

        expectAmbiguous(ctx, await ctx.useCase.save(saveDto()));
    });

    it('±1 день: сделка закрыта после полуночи — пишем её', async () => {
        const ctx = setupSave({
            deals: [
                deal('40', EARLIER_SALE),
                deal('50', '2026-11-16T01:00:00+03:00'),
            ],
        });

        await ctx.useCase.save(saveDto());

        expect(ctx.dealUpdates).toEqual([
            [50, { UF_CRM_OP_SALE_SOURCE: 'sale_src_xo' }],
        ]);
    });

    it('сделка закрыта через два дня — уже не кандидат, не пишем', async () => {
        const ctx = setupSave({
            deals: [deal('50', '2026-11-17T10:00:00+03:00', 'sale_src_site')],
        });

        expectAmbiguous(ctx, await ctx.useCase.save(saveDto()));
    });
});
