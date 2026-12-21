import {
    BadGatewayException,
    BadRequestException,
    ConflictException,
    ForbiddenException,
    UnprocessableEntityException,
} from '@nestjs/common';
import {
    ITEM,
    saveDto as dto,
    setupSave as setup,
} from './kpi-record-tags-save.fixture';

/**
 * «Изменить признаки» целиком на моках Битрикса: строка истории → пара KPI
 * по коду, запись целиком прямыми update (KPI первой), хранилище, поле
 * сделки и кэш финансов, журнал. Ошибки — по видам: 403, 400, 409, 422, 502.
 */
describe('KpiRecordTagsSaveUseCase', () => {
    it('продажа: KPI и история целиком, автопризнак остаётся, источник — в сделку и кэш', async () => {
        const ctx = setup();

        const response = await ctx.useCase.save(dto());

        expect(ctx.updates.map(update => update.IBLOCK_ID)).toEqual([
            '21',
            '22',
        ]);
        const kpiFields = ctx.updates[0].FIELDS as Record<string, unknown>;
        expect(kpiFields.PROPERTY_105).toEqual([
            'vip',
            'sale_src_xo',
            'taken_to_work',
        ]);
        expect(kpiFields.PROPERTY_104).toEqual(['CO_700', 'D_50']);
        expect(kpiFields.NAME).toBe('Событие');
        expect(ctx.dealUpdates).toEqual([
            [50, { UF_CRM_OP_SALE_SOURCE: 'sale_src_xo' }],
        ]);
        expect(ctx.financeCache.resetMonth).toHaveBeenCalledWith(
            'alfacentr.bitrix24.ru',
            '2026-11',
        );
        expect(ctx.store.updateTags).toHaveBeenCalledWith(
            'alfacentr.bitrix24.ru',
            [{ elementId: 900, tags: ['vip', 'sale_src_xo', 'taken_to_work'] }],
        );
        expect(ctx.journal.append).toHaveBeenCalledWith(
            'alfacentr.bitrix24.ru',
            '2026-11',
            expect.objectContaining({
                kpiElementId: 900,
                historyElementId: 901,
                before: ['sale_src_site', 'taken_to_work'],
                after: ['vip', 'sale_src_xo', 'taken_to_work'],
                saleSource: {
                    before: ['sale_src_site'],
                    after: ['sale_src_xo'],
                },
                by: { id: 10, name: 'Иванов Пётр', role: 'self' },
            }),
        );
        expect(response).toMatchObject({
            kpiElementId: 900,
            historyElementId: 901,
            saleSourceDealId: 50,
            storeUpdated: 1,
        });
        expect(response.notice).toContain('ноябрь 2026');
        expect(ctx.release).toHaveBeenCalled();
    });

    it('источник не менялся — сделку и кэш финансов не трогаем', async () => {
        const ctx = setup();

        await ctx.useCase.save(dto({ tags: ['vip', 'sale_src_site'] }));

        expect(ctx.dealUpdates).toEqual([]);
        expect(ctx.financeCache.resetMonth).not.toHaveBeenCalled();
    });

    it('признаки уже изменили — 409, ничего не пишем', async () => {
        const ctx = setup();

        await expect(
            ctx.useCase.save(dto({ expectedTags: ['vip'] })),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(ctx.updates).toEqual([]);
        expect(ctx.release).toHaveBeenCalled();
    });

    it('строку держит другой писатель — 409 «повторите»', async () => {
        const ctx = setup();
        ctx.rowLock.acquire.mockResolvedValueOnce(null);

        await expect(ctx.useCase.save(dto())).rejects.toBeInstanceOf(
            ConflictException,
        );
        expect(ctx.updates).toEqual([]);
    });

    it('нет права — 403', async () => {
        const ctx = setup();
        ctx.access.check.mockResolvedValueOnce({
            allowed: false,
            reason: 'selfExpired',
            editableUntil: null,
            requesterName: null,
        });

        await expect(ctx.useCase.save(dto())).rejects.toBeInstanceOf(
            ForbiddenException,
        );
    });

    it('несколько источников — можно: в сделку коды через запятую в порядке каталога', async () => {
        const ctx = setup();

        const response = await ctx.useCase.save(
            dto({ tags: ['sale_src_site', 'sale_src_xo'] }),
        );

        const kpiFields = ctx.updates[0].FIELDS as Record<string, unknown>;
        expect(kpiFields.PROPERTY_105).toEqual([
            'sale_src_xo',
            'sale_src_site',
            'taken_to_work',
        ]);
        expect(ctx.dealUpdates).toEqual([
            [50, { UF_CRM_OP_SALE_SOURCE: 'sale_src_xo,sale_src_site' }],
        ]);
        expect(response.saleSourceDealId).toBe(50);
    });

    it('тот же набор источников в другом порядке — сделку не трогаем', async () => {
        const ctx = setup({
            kpiTags: { '7': 'sale_src_site', '8': 'sale_src_xo' },
            dealSources: 'sale_src_xo,sale_src_site',
        });

        await ctx.useCase.save(
            dto({
                tags: ['sale_src_site', 'sale_src_xo'],
                expectedTags: ['sale_src_xo', 'sale_src_site'],
            }),
        );

        expect(ctx.updates).toHaveLength(2);
        expect(ctx.dealUpdates).toEqual([]);
        expect(ctx.financeCache.resetMonth).not.toHaveBeenCalled();
    });

    it('сняты все источники при обязательном — 400', async () => {
        const ctx = setup();

        await expect(
            ctx.useCase.save(dto({ tags: ['vip'] })),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(ctx.updates).toEqual([]);
    });

    it('план — 400: признаки правятся только у состоявшихся', async () => {
        const ctx = setup({ eventType: ITEM.call, eventAction: ITEM.plan });

        await expect(ctx.useCase.save(dto())).rejects.toBeInstanceOf(
            BadRequestException,
        );
    });

    it('нет поля «Признаки события» — 422', async () => {
        const ctx = setup({ noTagsField: true });

        await expect(ctx.useCase.save(dto())).rejects.toBeInstanceOf(
            UnprocessableEntityException,
        );
    });

    it('Битрикс не принял KPI — 502, историю и сделку не трогаем', async () => {
        const ctx = setup({ failKpiUpdate: true });

        await expect(ctx.useCase.save(dto())).rejects.toBeInstanceOf(
            BadGatewayException,
        );
        expect(ctx.updates).toEqual([]);
        expect(ctx.dealUpdates).toEqual([]);
        expect(ctx.store.updateTags).not.toHaveBeenCalled();
        expect(ctx.release).toHaveBeenCalled();
    });
});

describe('KpiRecordTagsOptionsUseCase', () => {
    it('варианты «Продажи»: признаки и источники, отмеченные, автопризнаки, пара', async () => {
        const ctx = setup({
            kpiTags: { '1': 'sale_src_site', '2': 'taken_to_work', '3': 'old' },
        });

        const options = await ctx.options.options(dto());

        expect(options).toEqual({
            editable: true,
            reason: null,
            role: 'self',
            editableUntil: null,
            kpiElementId: 900,
            historyElementId: 901,
            isSaleFinal: true,
            saleSourceRequired: true,
            options: [
                { code: 'vip', title: 'VIP', checked: false, group: null },
                {
                    code: 'sale_src_xo',
                    title: 'ХО',
                    checked: false,
                    group: 'sale_source',
                },
                {
                    code: 'sale_src_site',
                    title: 'Сайт',
                    checked: true,
                    group: 'sale_source',
                },
            ],
            autoTags: [{ code: 'taken_to_work', title: 'Взят в работу' }],
            keptTags: ['old'],
        });
        expect(ctx.bitrix.listItem.update).not.toHaveBeenCalled();
    });

    it('нет права — editable=false с причиной для человека', async () => {
        const ctx = setup();
        ctx.access.check.mockResolvedValueOnce({
            allowed: false,
            reason: 'foreign',
            editableUntil: null,
            requesterName: null,
        });

        expect(await ctx.options.options(dto())).toMatchObject({
            editable: false,
            role: null,
            reason: 'Это запись другого сотрудника — изменить её может его руководитель.',
        });
    });
});
