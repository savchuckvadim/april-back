import {
    ConflictException,
    NotFoundException,
    ServiceUnavailableException,
} from '@nestjs/common';
import {
    KPI_TAGS_KEY,
    saveDto,
    setupSave,
} from './kpi-record-tags-save.fixture';

/**
 * «Изменить признаки»: строки события по отдельности. Копии уникальных
 * презентаций правятся вместе с записью; сбой чтения связанной строки — не
 * «нет строки», а незаписанная строка в итоге; потерянный замок — 409;
 * повтор того же запроса — без 409; поле сделки выравнивается по записи.
 */
const PRESENTATION = { presentation: true, kpiTags: {} };
const presentationDto = saveDto({ tags: ['vip'], expectedTags: [] });

describe('KpiRecordTagsSaveUseCase: строки события', () => {
    it('«Презентация состоялась» с копиями уникальных — KPI, история и обе копии', async () => {
        const ctx = setupSave(PRESENTATION);

        const response = await ctx.useCase.save(presentationDto);

        expect(ctx.updates.map(update => update.ELEMENT_ID)).toEqual([
            900, 901, 902, 903,
        ]);
        expect(response.uniqElementIds).toEqual([902, 903]);
        expect(response.notice).not.toContain('сохраните ещё раз');
        expect(ctx.store.updateTags).toHaveBeenCalledWith(
            'alfacentr.bitrix24.ru',
            [
                { elementId: 900, tags: ['vip'] },
                { elementId: 902, tags: ['vip'] },
                { elementId: 903, tags: ['vip'] },
            ],
        );
        // Не «Продажа» — сделку не трогаем.
        expect(ctx.bitrix.deal.all).not.toHaveBeenCalled();
    });

    it('копии уникальных не прочитались — строка в итоге с ошибкой, подсказка и журнал', async () => {
        const ctx = setupSave({ ...PRESENTATION, failUniqRead: true });

        const response = await ctx.useCase.save(presentationDto);

        expect(ctx.updates.map(update => update.ELEMENT_ID)).toEqual([
            900, 901,
        ]);
        expect(response.rows).toContainEqual({
            list: 'kpi',
            elementId: null,
            written: false,
            error: expect.stringContaining('QUERY_LIMIT_EXCEEDED') as string,
        });
        expect(response.notice).toContain('сохраните ещё раз');
        const [, , entry] = ctx.journal.append.mock.calls[0] as [
            string,
            string,
            { failedRows: unknown[] },
        ];
        expect(entry.failedRows).toHaveLength(1);
    });

    it('история не перечиталась под замком — не пишем её, в итоге с ошибкой', async () => {
        const ctx = setupSave({ failHistoryReread: true });

        const response = await ctx.useCase.save(saveDto());

        expect(ctx.updates.map(update => update.ELEMENT_ID)).toEqual([900]);
        expect(response.rows).toContainEqual({
            list: 'history',
            elementId: 901,
            written: false,
            error: 'Gateway Timeout',
        });
        expect(response.notice).toContain('сохраните ещё раз');
    });

    it('история не записалась — KPI записана, итог по строкам и подсказка', async () => {
        const ctx = setupSave({ failHistoryUpdate: true });

        const response = await ctx.useCase.save(saveDto());

        expect(response.rows).toEqual([
            { list: 'kpi', elementId: 900, written: true, error: null },
            {
                list: 'history',
                elementId: 901,
                written: false,
                error: 'ERROR_ELEMENT_FIELD_VALUE',
            },
        ]);
        expect(response.notice).toContain('сохраните ещё раз');
    });

    it('KPI-пара не прочиталась — 503, ничего не пишем', async () => {
        const ctx = setupSave({ failKpiPairRead: true });

        await expect(ctx.useCase.save(saveDto())).rejects.toBeInstanceOf(
            ServiceUnavailableException,
        );
        expect(ctx.updates).toEqual([]);
    });

    it('замок потерян до записи — 409 «строку сейчас пишут», ничего не пишем', async () => {
        const ctx = setupSave();
        ctx.isHeld.mockResolvedValue(false);

        await expect(ctx.useCase.save(saveDto())).rejects.toBeInstanceOf(
            ConflictException,
        );
        expect(ctx.updates).toEqual([]);
        expect(ctx.release).toHaveBeenCalled();
    });

    it('замок потерян после записи KPI — остальное не пишем, но правка доходит до хранилища, журнала и сделки', async () => {
        const ctx = setupSave({ presentation: true });
        ctx.isHeld.mockResolvedValueOnce(true).mockResolvedValue(false);

        const response = await ctx.useCase.save(
            saveDto({ tags: ['vip'], expectedTags: [] }),
        );

        expect(ctx.updates.map(update => update.ELEMENT_ID)).toEqual([900]);
        expect(response.rows).toEqual([
            { list: 'kpi', elementId: 900, written: true, error: null },
            ...(
                [
                    ['history', 901],
                    ['kpi', 902],
                    ['kpi', 903],
                ] as const
            ).map(([list, elementId]) => ({
                list,
                elementId,
                written: false,
                error: 'Строку сейчас пишут — сохранение остановлено, повторите через минуту.',
            })),
        ]);
        expect(response.notice).toContain('сохраните ещё раз');
        expect(ctx.store.updateTags).toHaveBeenCalledWith(
            'alfacentr.bitrix24.ru',
            [
                {
                    elementId: 900,
                    tags: ['vip', 'sale_src_site', 'taken_to_work'],
                },
            ],
        );
        const [, , entry] = ctx.journal.append.mock.calls[0] as [
            string,
            string,
            { before: string[]; failedRows: unknown[] },
        ];
        // Настоящее «до» — признаки записи до этой правки.
        expect(entry.before).toEqual(['sale_src_site', 'taken_to_work']);
        expect(entry.failedRows).toHaveLength(3);
    });

    it('замок потерян после записи KPI у «Продажи» — сделка всё равно выравнивается', async () => {
        const ctx = setupSave();
        ctx.isHeld.mockResolvedValueOnce(true).mockResolvedValue(false);

        const response = await ctx.useCase.save(saveDto());

        expect(ctx.updates.map(update => update.ELEMENT_ID)).toEqual([900]);
        expect(ctx.dealUpdates).toEqual([
            [50, { UF_CRM_OP_SALE_SOURCE: 'sale_src_xo' }],
        ]);
        expect(response.saleSourceDealId).toBe(50);
    });

    it('повтор того же запроса после частичной записи — без 409, дописывает строки', async () => {
        const ctx = setupSave({
            kpiTags: { '1': 'vip', '2': 'sale_src_xo', '3': 'taken_to_work' },
            dealSources: 'sale_src_xo',
        });

        const response = await ctx.useCase.save(saveDto());

        expect(ctx.updates.map(update => update.ELEMENT_ID)).toEqual([
            900, 901,
        ]);
        expect(
            (ctx.updates[1].FIELDS as Record<string, unknown>).PROPERTY_205,
        ).toEqual(['vip', 'sale_src_xo', 'taken_to_work']);
        expect(response.tags).toEqual(['vip', 'sale_src_xo', 'taken_to_work']);
    });

    it('сделка разошлась с записью (прошлый сбой) — выравниваем при сохранении без смены источников', async () => {
        const ctx = setupSave({ dealSources: 'sale_src_xo' });

        const response = await ctx.useCase.save(
            saveDto({ tags: ['sale_src_site'] }),
        );

        expect(ctx.dealUpdates).toEqual([
            [50, { UF_CRM_OP_SALE_SOURCE: 'sale_src_site' }],
        ]);
        expect(ctx.financeCache.resetMonth).toHaveBeenCalledTimes(1);
        expect(response.saleSourceDealId).toBe(50);
    });

    it('сделка не записалась — подсказка «сохраните ещё раз», правка в KPI остаётся', async () => {
        const ctx = setupSave({ failDealUpdate: true });

        const response = await ctx.useCase.save(saveDto());

        expect(ctx.updates.map(update => update.ELEMENT_ID)).toEqual([
            900, 901,
        ]);
        expect(response.saleSourceDealId).toBeNull();
        expect(response.notice).toContain(
            'Источник продажи в сделке не обновлён',
        );
        expect(ctx.financeCache.resetMonth).not.toHaveBeenCalled();
    });

    it('продажа без источника при обязательном — сохраняется без источника, сделку не трогаем', async () => {
        const ctx = setupSave({ kpiTags: { '1': 'taken_to_work' } });

        const options = await ctx.options.options(saveDto());
        await ctx.useCase.save(saveDto({ tags: ['vip'], expectedTags: [] }));

        expect(options.saleSourceRequired).toBe(false);
        expect(
            (ctx.updates[0].FIELDS as Record<string, unknown>)[KPI_TAGS_KEY],
        ).toEqual(['vip', 'taken_to_work']);
        expect(ctx.bitrix.deal.all).not.toHaveBeenCalled();
        expect(ctx.dealUpdates).toEqual([]);
    });

    it('повторная продажа: две выигранные сделки — пишем ту, что записала эта запись, не прошлую', async () => {
        const ctx = setupSave({
            deals: [
                {
                    ID: '40',
                    CLOSEDATE: '2026-11-15T09:00:00+03:00',
                    STAGE_SEMANTIC_ID: 'S',
                    UF_CRM_OP_SALE_SOURCE: 'sale_src_xo,sale_src_site',
                },
                {
                    ID: '50',
                    CLOSEDATE: '2026-11-15T10:00:00+03:00',
                    STAGE_SEMANTIC_ID: 'S',
                    UF_CRM_OP_SALE_SOURCE: 'sale_src_site',
                },
            ],
        });

        await ctx.useCase.save(saveDto());

        expect(ctx.dealUpdates).toEqual([
            [50, { UF_CRM_OP_SALE_SOURCE: 'sale_src_xo' }],
        ]);
    });

    it('две выигранные без своего значения — по дню закрытия; прошлая продажа другого дня не трогается', async () => {
        const ctx = setupSave({
            deals: [
                {
                    ID: '40',
                    CLOSEDATE: '2026-03-10T10:00:00+03:00',
                    STAGE_SEMANTIC_ID: 'S',
                    UF_CRM_OP_SALE_SOURCE: '',
                },
                {
                    ID: '50',
                    CLOSEDATE: '2026-11-15T10:00:00+03:00',
                    STAGE_SEMANTIC_ID: 'S',
                    UF_CRM_OP_SALE_SOURCE: '',
                },
            ],
        });

        await ctx.useCase.save(saveDto());

        expect(ctx.dealUpdates).toEqual([
            [50, { UF_CRM_OP_SALE_SOURCE: 'sale_src_xo' }],
        ]);
    });

    it('сделку не определить однозначно — не пишем, подсказка и журнал, кэш не трогаем', async () => {
        const ctx = setupSave({
            deals: ['40', '50'].map(ID => ({
                ID,
                CLOSEDATE: '2026-11-15T10:00:00+03:00',
                STAGE_SEMANTIC_ID: 'S',
                UF_CRM_OP_SALE_SOURCE: '',
            })),
        });

        const response = await ctx.useCase.save(saveDto());

        expect(ctx.dealUpdates).toEqual([]);
        expect(ctx.financeCache.resetMonth).not.toHaveBeenCalled();
        expect(response.saleSourceDealId).toBeNull();
        expect(response.notice).toContain(
            'Источник продажи в сделке не обновлён: не удалось однозначно определить сделку продажи',
        );
        const [, , entry] = ctx.journal.append.mock.calls[0] as [
            string,
            string,
            { dealSync: string },
        ];
        expect(entry.dealSync).toBe('ambiguous');
    });

    it('история без KPI-пары (Битрикс: «not found») — «не нашлась запись KPI», не 503', async () => {
        const ctx = setupSave({ kpiPairNotFound: true });

        await expect(ctx.useCase.save(saveDto())).rejects.toBeInstanceOf(
            NotFoundException,
        );
        const options = await ctx.options.options(saveDto());
        expect(options.editable).toBe(false);
        expect(options.reason).toContain('Не нашлась запись KPI');
    });
});
