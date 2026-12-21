import {
    BadGatewayException,
    BadRequestException,
    ConflictException,
    ForbiddenException,
    UnprocessableEntityException,
} from '@nestjs/common';
import type { PBXService } from '@/modules/pbx';
import type { EventTagDefinition } from '@lib/portal-lib/store/app-settings/lib/event-tags.const';
import type { EventReportSettingsResolver } from '../../event-report/services/settings/event-report-settings.resolver';
import type { SaleSourceFinanceCacheService } from '../../event-report/services/sale-source/sale-source-finance-cache.service';
import type { KpiListRowLock } from '../../shared/kpi-list-flow/services/kpi-list-row-lock.service';
import type { KpiRecordTagsSaveDto } from '../dto/kpi-record-tags-request.dto';
import type { KpiRecordTagsAccessService } from '../services/kpi-record-tags-access.service';
import type { KpiRecordTagsJournalService } from '../services/kpi-record-tags-journal.service';
import type { KpiRecordTagsStoreService } from '../services/kpi-record-tags-store.service';
import { KpiRecordTagsAftermath } from '../use-cases/kpi-record-tags.aftermath';
import { KpiRecordTagsSaveUseCase } from '../use-cases/kpi-record-tags-save.use-case';
import { KpiRecordTagsOptionsUseCase } from '../use-cases/kpi-record-tags-options.use-case';
import { KpiRecordTagsTargetLoader } from '../use-cases/kpi-record-tags-target.loader';

/**
 * «Изменить признаки» целиком на моках Битрикса: строка истории → пара KPI
 * по коду, запись целиком прямыми update (KPI первой), хранилище, поле
 * сделки и кэш финансов при смене источника, журнал. Ошибки — по видам:
 * 403, 400, 409, 422, 502.
 */
const CATALOG: EventTagDefinition[] = [
    { code: 'vip', title: 'VIP', types: [] },
    { code: 'sale_src_xo', title: 'ХО', types: ['sale'] },
    { code: 'sale_src_site', title: 'Сайт', types: ['sale'] },
];

const LISTS = {
    sales_kpi: { group: 'sales', type: 'kpi', bitrixId: 21 },
    sales_history: { group: 'sales', type: 'history', bitrixId: 22 },
} as const;

const fieldsOf = (prefix: 'sales_kpi' | 'sales_history', base: number) => ({
    event_type: {
        code: `${prefix}_event_type`,
        bitrixId: String(base),
        bitrixCamelId: `PROPERTY_${base}`,
        items: [
            { code: 'ev_success', bitrixId: 501 },
            { code: 'call', bitrixId: 502 },
            { code: 'presentation', bitrixId: 503 },
        ],
    },
    event_action: {
        code: `${prefix}_event_action`,
        bitrixId: String(base + 1),
        bitrixCamelId: `PROPERTY_${base + 1}`,
        items: [
            { code: 'done', bitrixId: 601 },
            { code: 'plan', bitrixId: 602 },
        ],
    },
    responsible: { bitrixCamelId: `PROPERTY_${base + 2}`, items: [] },
    event_date: { bitrixCamelId: `PROPERTY_${base + 3}`, items: [] },
    crm: { bitrixCamelId: `PROPERTY_${base + 4}`, items: [] },
    tags: { bitrixCamelId: `PROPERTY_${base + 5}`, items: [] },
});
const KPI_FIELDS = fieldsOf('sales_kpi', 100);
const HISTORY_FIELDS = fieldsOf('sales_history', 200);

const NOW = new Date();
const createdAgo = (hours: number): string => {
    const date = new Date(NOW.getTime() - hours * 60 * 60 * 1000);
    const pad = (value: number) => String(value).padStart(2, '0');
    // Время портала (Москва, UTC+3) в формате записи списка.
    const local = new Date(date.getTime() + 3 * 60 * 60 * 1000);
    return (
        `${pad(local.getUTCDate())}.${pad(local.getUTCMonth() + 1)}.` +
        `${local.getUTCFullYear()} ${pad(local.getUTCHours())}:` +
        `${pad(local.getUTCMinutes())}:00`
    );
};

interface Over {
    eventType?: number;
    eventAction?: number;
    kpiTags?: Record<string, string>;
    createdHoursAgo?: number;
    failKpiUpdate?: boolean;
    noTagsField?: boolean;
}

const element = (
    base: number,
    id: number,
    code: string,
    over: Over,
): Record<string, unknown> => ({
    ID: String(id),
    CODE: code,
    NAME: 'Продажа',
    DATE_CREATE: createdAgo(over.createdHoursAgo ?? 2),
    [`PROPERTY_${base}`]: { '1': String(over.eventType ?? 501) },
    [`PROPERTY_${base + 1}`]: { '2': String(over.eventAction ?? 601) },
    [`PROPERTY_${base + 2}`]: { '3': '10' },
    [`PROPERTY_${base + 3}`]: { '4': '15.11.2026 12:00:01' },
    [`PROPERTY_${base + 4}`]: { '5': 'CO_700', '6': 'D_50' },
    [`PROPERTY_${base + 5}`]: over.kpiTags ?? {
        '7': 'sale_src_site',
        '8': 'taken_to_work',
    },
});

function setup(over: Over = {}) {
    const code = 'final_sale_700_50_10';
    const kpi = element(100, 900, code, over);
    const history = element(200, 901, code, over);
    const updates: Record<string, unknown>[] = [];
    const dealUpdates: [number, Record<string, unknown>][] = [];
    const bitrix = {
        listItem: {
            get: jest.fn((dto: Record<string, unknown>) => {
                const fromKpi = dto.IBLOCK_ID === '21';
                const row = fromKpi ? kpi : history;
                const filter = dto.filter as { ID?: number } | undefined;
                const hit =
                    dto.ELEMENT_CODE === code || filter?.ID === Number(row.ID);
                return Promise.resolve({ result: hit ? [row] : [] });
            }),
            update: jest.fn((dto: Record<string, unknown>) => {
                if (over.failKpiUpdate && dto.IBLOCK_ID === '21') {
                    return Promise.reject(
                        new Error('ERROR_ELEMENT_FIELD_VALUE'),
                    );
                }
                updates.push(dto);
                return Promise.resolve(true);
            }),
        },
        deal: {
            all: jest.fn().mockResolvedValue([
                {
                    ID: '50',
                    CLOSEDATE: '2026-11-15T10:00:00+03:00',
                    STAGE_SEMANTIC_ID: 'S',
                    UF_CRM_OP_SALE_SOURCE: 'sale_src_site',
                },
            ]),
            update: jest.fn((id: number, fields: Record<string, unknown>) => {
                dealUpdates.push([id, fields]);
                return Promise.resolve(true);
            }),
        },
    };
    const portal = {
        getTimezone: () => 'Europe/Moscow',
        getListByCode: (listCode: keyof typeof LISTS) => LISTS[listCode],
        getIdByCodeFieldList: (
            list: { type: string },
            fieldCode: keyof typeof KPI_FIELDS,
        ) =>
            over.noTagsField && fieldCode === 'tags'
                ? undefined
                : (list.type === 'kpi' ? KPI_FIELDS : HISTORY_FIELDS)[
                      fieldCode
                  ],
        getDealFieldBitrixIdByCode: (fieldCode: string) =>
            fieldCode === 'op_sale_source' ? 'UF_CRM_OP_SALE_SOURCE' : '',
        getDealCategoryByCode: () => ({ bitrixId: 31 }),
    };
    const pbx = {
        init: jest.fn().mockResolvedValue({ bitrix, PortalModel: portal }),
    } as unknown as PBXService;
    const access = {
        check: jest.fn().mockResolvedValue({
            allowed: true,
            role: 'self',
            editableUntil: null,
            requesterName: 'Иванов Пётр',
        }),
    };
    const settings = {
        eventTags: jest.fn().mockResolvedValue(CATALOG),
        requireSaleSource: jest.fn().mockResolvedValue(true),
    } as unknown as EventReportSettingsResolver;
    const release = jest.fn().mockResolvedValue(undefined);
    const rowLock = {
        acquire: jest.fn().mockResolvedValue({ release }),
    };
    const store = {
        updateTags: jest.fn().mockResolvedValue(1),
        closedMonthNotice: jest
            .fn()
            .mockResolvedValue(
                'В отчёте за ноябрь 2026 изменение будет видно после «Пересчитать».',
            ),
    };
    const journal = { append: jest.fn().mockResolvedValue(undefined) };
    const financeCache = { resetMonth: jest.fn().mockResolvedValue(undefined) };
    const loader = new KpiRecordTagsTargetLoader(
        pbx,
        access as unknown as KpiRecordTagsAccessService,
        settings,
    );
    const useCase = new KpiRecordTagsSaveUseCase(
        loader,
        rowLock as unknown as KpiListRowLock,
        new KpiRecordTagsAftermath(
            store as unknown as KpiRecordTagsStoreService,
            journal as unknown as KpiRecordTagsJournalService,
            financeCache as unknown as SaleSourceFinanceCacheService,
        ),
    );
    return {
        useCase,
        options: new KpiRecordTagsOptionsUseCase(loader),
        bitrix,
        updates,
        dealUpdates,
        access,
        rowLock,
        release,
        store,
        journal,
        financeCache,
    };
}

const dto = (
    over: Partial<KpiRecordTagsSaveDto> = {},
): KpiRecordTagsSaveDto => ({
    domain: 'alfacentr.bitrix24.ru',
    requesterUserId: '10',
    list: 'history',
    elementId: 901,
    tags: ['vip', 'sale_src_xo'],
    expectedTags: ['sale_src_site'],
    ...over,
});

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
        expect(kpiFields.NAME).toBe('Продажа');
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
        const ctx = setup({ eventType: 502, eventAction: 602 });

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
