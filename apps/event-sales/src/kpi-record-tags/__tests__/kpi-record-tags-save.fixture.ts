import type { PBXService } from '@/modules/pbx';
import type { EventTagDefinition } from '@lib/portal-lib/store/app-settings/lib/event-tags.const';
import type { EventReportSettingsResolver } from '../../event-report/services/settings/event-report-settings.resolver';
import type { SaleSourceFinanceCacheService } from '../../event-report/services/sale-source/sale-source-finance-cache.service';
import type { KpiListRowLock } from '../../shared/kpi-list-flow/services/kpi-list-row-lock.service';
import type { KpiRecordTagsSaveDto } from '../dto/kpi-record-tags-request.dto';
import type { KpiRecordAppUserZoneService } from '../services/kpi-record-app-user-zone.service';
import type { KpiRecordTagsAccessService } from '../services/kpi-record-tags-access.service';
import type { KpiRecordTagsJournalService } from '../services/kpi-record-tags-journal.service';
import type { KpiRecordTagsStoreService } from '../services/kpi-record-tags-store.service';
import { KpiRecordTagsAftermath } from '../use-cases/kpi-record-tags.aftermath';
import { KpiRecordTagsOptionsUseCase } from '../use-cases/kpi-record-tags-options.use-case';
import { KpiRecordTagsSaveUseCase } from '../use-cases/kpi-record-tags-save.use-case';
import { KpiRecordTagsTargetLoader } from '../use-cases/kpi-record-tags-target.loader';

/**
 * Стенд «Изменить признаки» на моках Битрикса: списки KPI (21) и «ОП
 * История» (22), финал «Продажа» или «Презентация состоялась» с копиями
 * уникальных, сбои чтения и записи по строкам, поле сделки.
 */
export const CATALOG: EventTagDefinition[] = [
    { code: 'vip', title: 'VIP', types: [] },
    { code: 'sale_src_xo', title: 'ХО', types: ['sale'] },
    { code: 'sale_src_site', title: 'Сайт', types: ['sale'] },
];

/** bitrixId пунктов «Тип события» и «Действие» в стенде. */
export const ITEM = {
    evSuccess: 501,
    call: 502,
    presentation: 503,
    presentationUniq: 504,
    done: 601,
    plan: 602,
} as const;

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
            { code: 'ev_success', bitrixId: ITEM.evSuccess },
            { code: 'call', bitrixId: ITEM.call },
            { code: 'presentation', bitrixId: ITEM.presentation },
            { code: 'presentation_uniq', bitrixId: ITEM.presentationUniq },
        ],
    },
    event_action: {
        code: `${prefix}_event_action`,
        bitrixId: String(base + 1),
        bitrixCamelId: `PROPERTY_${base + 1}`,
        items: [
            { code: 'done', bitrixId: ITEM.done },
            { code: 'plan', bitrixId: ITEM.plan },
        ],
    },
    responsible: { bitrixCamelId: `PROPERTY_${base + 2}`, items: [] },
    event_date: { bitrixCamelId: `PROPERTY_${base + 3}`, items: [] },
    crm: { bitrixCamelId: `PROPERTY_${base + 4}`, items: [] },
    tags: { bitrixCamelId: `PROPERTY_${base + 5}`, items: [] },
});
const KPI_FIELDS = fieldsOf('sales_kpi', 100);
const HISTORY_FIELDS = fieldsOf('sales_history', 200);

/** Ключ поля признаков у KPI-строки стенда. */
export const KPI_TAGS_KEY = 'PROPERTY_105';

export interface SaveFixtureOver {
    eventType?: number;
    eventAction?: number;
    kpiTags?: Record<string, string>;
    /** Запись — «Презентация состоялась» с копиями уникальных (id 902, 903). */
    presentation?: boolean;
    failKpiUpdate?: boolean;
    failHistoryUpdate?: boolean;
    /** Сбой ПОВТОРНОГО чтения строки истории (под замком). */
    failHistoryReread?: boolean;
    /** Сбой выборки копий уникальных. */
    failUniqRead?: boolean;
    /** Сбой чтения KPI-пары по коду. */
    failKpiPairRead?: boolean;
    /** KPI-пары нет: Битрикс отвечает на ELEMENT_CODE ошибкой «not found». */
    kpiPairNotFound?: boolean;
    noTagsField?: boolean;
    /** Что лежит в поле сделки «Источник продажи». */
    dealSources?: string;
    /** Сделки привязок целиком (повторная продажа и т. п.) — вместо одной. */
    deals?: Record<string, unknown>[];
    failDealUpdate?: boolean;
}

const element = (
    base: number,
    id: number,
    code: string,
    over: SaveFixtureOver,
    eventType: number,
): Record<string, unknown> => ({
    ID: String(id),
    CODE: code,
    NAME: 'Событие',
    DATE_CREATE: '15.11.2026 12:00:05',
    [`PROPERTY_${base}`]: { '1': String(eventType) },
    [`PROPERTY_${base + 1}`]: { '2': String(over.eventAction ?? ITEM.done) },
    [`PROPERTY_${base + 2}`]: { '3': '10' },
    [`PROPERTY_${base + 3}`]: { '4': '15.11.2026 12:00:01' },
    [`PROPERTY_${base + 4}`]: { '5': 'CO_700', '6': 'D_50' },
    [`PROPERTY_${base + 5}`]: over.kpiTags ?? {
        '7': 'sale_src_site',
        '8': 'taken_to_work',
    },
});

export function setupSave(over: SaveFixtureOver = {}) {
    const mainType =
        over.eventType ??
        (over.presentation ? ITEM.presentation : ITEM.evSuccess);
    const kpiCode = over.presentation ? 'kpi_700_lx1' : 'final_sale_700_50_10';
    const historyCode = over.presentation
        ? 'history_700_lx1'
        : 'final_sale_700_50_10';
    const kpi = element(100, 900, kpiCode, over, mainType);
    const history = element(200, 901, historyCode, over, mainType);
    const uniq = over.presentation
        ? [902, 903].map(id =>
              element(100, id, `700_50_${id}`, over, ITEM.presentationUniq),
          )
        : [];
    const kpiRows = [kpi, ...uniq];
    const reads = new Map<number, number>();
    const updates: Record<string, unknown>[] = [];
    const dealUpdates: [number, Record<string, unknown>][] = [];
    const fail = (text: string) => Promise.reject(new Error(text));
    const bitrix = {
        user: { getCurrent: jest.fn().mockResolvedValue({ result: {} }) },
        listItem: {
            get: jest.fn((query: Record<string, unknown>) => {
                const fromKpi = query.IBLOCK_ID === '21';
                const filter = query.filter as
                    | Record<string, unknown>
                    | undefined;
                if (filter && '=PROPERTY_104' in filter) {
                    return over.failUniqRead
                        ? fail('QUERY_LIMIT_EXCEEDED')
                        : Promise.resolve({ result: kpiRows });
                }
                if (query.ELEMENT_CODE !== undefined) {
                    if (fromKpi && over.failKpiPairRead) return fail('503');
                    if (fromKpi && over.kpiPairNotFound) {
                        return fail('Element not found');
                    }
                    const pool = fromKpi ? kpiRows : [history];
                    const row = pool.find(
                        item => item.CODE === query.ELEMENT_CODE,
                    );
                    return Promise.resolve({ result: row ? [row] : [] });
                }
                const id = Number(filter?.ID);
                const count = (reads.get(id) ?? 0) + 1;
                reads.set(id, count);
                if (id === 901 && count > 1 && over.failHistoryReread) {
                    return fail('Gateway Timeout');
                }
                const pool = fromKpi ? kpiRows : [history];
                const row = pool.find(item => Number(item.ID) === id);
                return Promise.resolve({ result: row ? [row] : [] });
            }),
            update: jest.fn((query: Record<string, unknown>) => {
                if (over.failKpiUpdate && query.ELEMENT_ID === 900) {
                    return fail('ERROR_ELEMENT_FIELD_VALUE');
                }
                if (over.failHistoryUpdate && query.ELEMENT_ID === 901) {
                    return fail('ERROR_ELEMENT_FIELD_VALUE');
                }
                updates.push(query);
                return Promise.resolve(true);
            }),
        },
        deal: {
            all: jest.fn().mockResolvedValue(
                over.deals ?? [
                    {
                        ID: '50',
                        CLOSEDATE: '2026-11-15T10:00:00+03:00',
                        STAGE_SEMANTIC_ID: 'S',
                        UF_CRM_OP_SALE_SOURCE:
                            over.dealSources ?? 'sale_src_site',
                    },
                ],
            ),
            update: jest.fn((id: number, fields: Record<string, unknown>) => {
                if (over.failDealUpdate) return fail('timeout');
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
    const isHeld = jest.fn().mockResolvedValue(true);
    const rowLock = {
        acquire: jest.fn().mockResolvedValue({ release, isHeld }),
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
    const zone = { zoneOf: jest.fn().mockResolvedValue(null) };
    const loader = new KpiRecordTagsTargetLoader(
        pbx,
        access as unknown as KpiRecordTagsAccessService,
        settings,
        zone as unknown as KpiRecordAppUserZoneService,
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
        isHeld,
        store,
        journal,
        financeCache,
        zone,
    };
}

export const saveDto = (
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
