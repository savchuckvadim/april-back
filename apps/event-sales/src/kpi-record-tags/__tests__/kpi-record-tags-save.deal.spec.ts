import { saveDto, setupSave } from './kpi-record-tags-save.fixture';

/**
 * «Изменить признаки» у «Продажи»: в какую сделку пишутся источники
 * (решение 21.12.2026, окончательное). Кандидаты — выигранные основные,
 * закрытые в местный день события записи (15.11.2026; день закрытия —
 * дата CLOSEDATE, как в «Финансах»): одна — пишем; несколько — по
 * источникам до правки (набором, без порядка). В этот день есть основная,
 * но не выигранная — не пишем. Сделок дня нет — ±1 день, и при источниках
 * до правки поле обязано с ними совпасть. Иначе сделку не трогаем:
 * подсказка и журнал «ambiguous».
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

    it('прошлая продажа выиграна накануне, своя проиграна или в работе — не пишем', async () => {
        for (const stage of ['F', 'P']) {
            const ctx = setupSave({
                deals: [
                    deal('40', '2026-11-14T10:00:00+03:00', 'sale_src_site'),
                    deal('50', EVENT_DAY_SALE, 'sale_src_site', stage),
                ],
            });

            expectAmbiguous(ctx, await ctx.useCase.save(saveDto()));
        }
    });

    it('±1 день: сделка закрыта после полуночи и хранит источники записи — пишем её', async () => {
        const ctx = setupSave({
            deals: [
                deal('40', EARLIER_SALE),
                deal('50', '2026-11-16T01:00:00+03:00', 'sale_src_site'),
            ],
        });

        await ctx.useCase.save(saveDto());

        expect(ctx.dealUpdates).toEqual([
            [50, { UF_CRM_OP_SALE_SOURCE: 'sale_src_xo' }],
        ]);
    });

    it('±1 день: единственная соседняя сделка без источников записи — не пишем', async () => {
        const ctx = setupSave({
            deals: [deal('40', '2026-11-14T10:00:00+03:00', 'sale_src_xo')],
        });

        expectAmbiguous(ctx, await ctx.useCase.save(saveDto()));
    });

    it('каталог переставили: своя сделка находится по набору, тот же набор не переписываем', async () => {
        const reordered = setupSave({
            kpiTags: { '7': 'sale_src_xo', '8': 'sale_src_site' },
            deals: [
                deal('40', '2026-11-15T09:00:00+03:00', 'sale_src_xo'),
                deal('50', EVENT_DAY_SALE, 'sale_src_site,sale_src_xo'),
            ],
        });

        await reordered.useCase.save(
            saveDto({ expectedTags: ['sale_src_xo', 'sale_src_site'] }),
        );

        expect(reordered.dealUpdates).toEqual([
            [50, { UF_CRM_OP_SALE_SOURCE: 'sale_src_xo' }],
        ]);

        const same = setupSave({
            kpiTags: { '7': 'sale_src_xo', '8': 'sale_src_site' },
            deals: [deal('50', EVENT_DAY_SALE, 'sale_src_site,sale_src_xo')],
        });

        const response = await same.useCase.save(
            saveDto({
                tags: ['vip', 'sale_src_site', 'sale_src_xo'],
                expectedTags: ['sale_src_xo', 'sale_src_site'],
            }),
        );

        expect(same.dealUpdates).toEqual([]);
        expect(same.financeCache.resetMonth).not.toHaveBeenCalled();
        expect(response.notice ?? '').not.toContain('Источник продажи');
    });

    it('источник ушёл из каталога — своя сделка всё равно находится по набору до правки', async () => {
        const ctx = setupSave({
            kpiTags: { '7': 'sale_src_old', '8': 'sale_src_site' },
            deals: [
                deal('40', '2026-11-15T09:00:00+03:00', 'sale_src_site'),
                deal('50', EVENT_DAY_SALE, 'sale_src_old,sale_src_site'),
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
