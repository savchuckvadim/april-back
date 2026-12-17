import {
    REPORT_VIEW_PLAN_COLUMN_CODES,
    isReportViewLabelKey,
} from '@lib/portal-lib/store/app-settings';
import type { PBXService } from '@/modules/pbx';
import {
    KPI_LIST_FIELDS,
    KPI_LIST_REPORT_COLUMNS,
    listField,
} from '../../report/__tests__/fixtures/kpi-list.fixture';
import { PortalViewIndicatorsService } from '../portal-view-indicators.service';
import {
    buildIndicatorCatalog,
    cleanIndicatorName,
    PLAN_COLUMN_INDICATORS,
} from '../portal-view-indicators.util';
import type { PortalViewReader } from '../portal-view.reader';
import { DEFAULT_VIEW, DOMAIN } from './portal-view.fixtures';
import type { EventTagTitlesReader } from '../../report';

/** Каталог признаков: только встроенные названия. */
const TAG_TITLES = {
    read: jest.fn().mockResolvedValue({ taken_to_work: 'Взят в работу' }),
};

/** Список KPI с полем даты следующей коммуникации — «К исполнению» считается. */
const FIELDS_WITH_PLAN_DATE = [
    ...KPI_LIST_FIELDS,
    listField('sales_kpi_plan_date', 'PROPERTY_104'),
];

const DUE_KEYS = [
    'ev:result_communication_due',
    'ev:call_due',
    'ev:site_due',
    'ev:presentation_due',
];

const CALLING_KEYS = [
    'call:all',
    'call:30',
    'call:60',
    'call:180',
    'call:300',
    'call:600',
];

/**
 * Сервис каталога на портале с заданным списком KPI (или без него) и
 * настройкой «К исполнению» в виде отчёта портала.
 */
function buildService(
    listFields: typeof KPI_LIST_FIELDS | null,
    dueEnabled = false,
) {
    const getListByCode = jest.fn((code: string) =>
        code === 'sales_kpi' && listFields
            ? { bitrixId: '55', bitrixfields: listFields }
            : undefined,
    );
    const pbx = {
        init: jest.fn().mockResolvedValue({ PortalModel: { getListByCode } }),
    };
    const view = {
        read: jest.fn().mockResolvedValue({ ...DEFAULT_VIEW, dueEnabled }),
    };
    const service = new PortalViewIndicatorsService(
        pbx as unknown as PBXService,
        view as unknown as PortalViewReader,
        TAG_TITLES as unknown as EventTagTitlesReader,
    );
    return { service, pbx, view, getListByCode };
}

describe('каталог показателей: сборка', () => {
    it('cleanIndicatorName: пробелы по краям убраны, повторные схлопнуты', () => {
        expect(cleanIndicatorName('План  Презентация')).toBe(
            'План Презентация',
        );
        expect(cleanIndicatorName(' Презентация')).toBe('Презентация');
        expect(cleanIndicatorName('  ')).toBe('');
    });

    it('события в порядке отчёта (синтетические первыми), затем звонки, затем планы', () => {
        const catalog = buildIndicatorCatalog(KPI_LIST_REPORT_COLUMNS);
        const events = catalog.filter(item => item.group === 'events');

        expect(events.map(item => item.key)).toEqual(
            KPI_LIST_REPORT_COLUMNS.map(column => `ev:${column.innerCode}`),
        );
        expect(events.slice(0, 2)).toEqual([
            {
                key: 'ev:result_communication_plan',
                group: 'events',
                name: 'План',
                factKey: null,
            },
            {
                key: 'ev:result_communication_done',
                group: 'events',
                name: 'Результативные',
                factKey: null,
            },
        ]);
        expect(catalog.map(item => item.group)).toEqual([
            ...events.map(() => 'events'),
            ...CALLING_KEYS.map(() => 'callings'),
            ...catalog
                .filter(item => item.group === 'plans')
                .map(() => 'plans'),
        ]);
    });

    it('названия событий без лишних пробелов', () => {
        const names = buildIndicatorCatalog(KPI_LIST_REPORT_COLUMNS)
            .filter(item => item.group === 'events')
            .map(item => item.name);

        expect(names).toContain('План Презентация');
        expect(names).toContain('Презентация');
        expect(names).toContain('План През. уникальная');
        expect(names.every(name => name === name.trim())).toBe(true);
        expect(names.some(name => name.includes('  '))).toBe(false);
    });

    it('звонки — все бакеты с названиями таблицы звонков', () => {
        const callings = buildIndicatorCatalog([]).filter(
            item => item.group === 'callings',
        );

        expect(callings.map(item => item.key)).toEqual(CALLING_KEYS);
        expect(callings[0]).toEqual({
            key: 'call:all',
            group: 'callings',
            name: 'Наборов номера',
            factKey: null,
        });
    });

    it('планы: только с фактом в событиях или звонках портала, с ключом факта', () => {
        const plans = buildIndicatorCatalog(KPI_LIST_REPORT_COLUMNS).filter(
            item => item.group === 'plans',
        );

        expect(plans).toEqual([
            {
                key: 'plan:calls_done',
                group: 'plans',
                name: 'Звонки',
                factKey: 'ev:call_done',
            },
            {
                key: 'plan:presentations_done',
                group: 'plans',
                name: 'Презентации',
                factKey: 'ev:presentation_done',
            },
            {
                key: 'plan:offers_sent',
                group: 'plans',
                name: 'КП',
                factKey: 'ev:ev_offer_act_send',
            },
            {
                key: 'plan:sales_count',
                group: 'plans',
                name: 'Продажи (шт)',
                factKey: 'ev:ev_success_done',
            },
            {
                key: 'plan:calls_over_30s',
                group: 'plans',
                name: 'Звонки > 30 сек',
                factKey: 'call:30',
            },
            {
                key: 'plan:calls_over_60s',
                group: 'plans',
                name: 'Звонки > 60 сек',
                factKey: 'call:60',
            },
        ]);
        // Счетов на портале нет — плана «Счета» в каталоге нет.
        expect(plans.map(item => item.key)).not.toContain('plan:invoices_sent');
    });

    it('без событий остаются звонки и планы со звонковым фактом', () => {
        const catalog = buildIndicatorCatalog([]);

        expect(catalog.filter(item => item.group === 'events')).toEqual([]);
        expect(
            catalog
                .filter(item => item.group === 'plans')
                .map(item => item.key),
        ).toEqual(['plan:calls_over_30s', 'plan:calls_over_60s']);
    });

    it('повтор колонки события — один показатель; все ключи годятся для своих названий', () => {
        const catalog = buildIndicatorCatalog([
            ...KPI_LIST_REPORT_COLUMNS,
            { innerCode: 'call_plan', name: 'Повтор' },
        ]);
        const keys = catalog.map(item => item.key);

        expect(new Set(keys).size).toBe(keys.length);
        expect(keys.every(isReportViewLabelKey)).toBe(true);
    });

    it('плановые колонки каталога планов совпадают со списком настройки портала', () => {
        expect(PLAN_COLUMN_INDICATORS.map(indicator => indicator.code)).toEqual(
            [...REPORT_VIEW_PLAN_COLUMN_CODES],
        );
    });
});

describe('PortalViewIndicatorsService', () => {
    it('строит каталог по списку KPI портала домена', async () => {
        const { service, pbx, getListByCode } = buildService(KPI_LIST_FIELDS);

        const catalog = await service.forDomain(DOMAIN);

        expect(pbx.init).toHaveBeenCalledWith(DOMAIN);
        expect(getListByCode).toHaveBeenCalledWith('sales_kpi');
        expect(catalog).toEqual(buildIndicatorCatalog(KPI_LIST_REPORT_COLUMNS));
    });

    it('портал без списка KPI — без событий, но не падает', async () => {
        const { service } = buildService(null);

        const catalog = await service.forDomain(DOMAIN);

        expect(catalog.some(item => item.group === 'events')).toBe(false);
        expect(catalog.filter(item => item.group === 'callings')).toHaveLength(
            CALLING_KEYS.length,
        );
    });

    it('портал без полей действия и типа — тоже без событий', async () => {
        const { service } = buildService([KPI_LIST_FIELDS[2]]);

        const catalog = await service.forDomain(DOMAIN);

        expect(catalog.some(item => item.group === 'events')).toBe(false);
    });

    it('ошибка чтения портала не глушится', async () => {
        const { service, pbx } = buildService(KPI_LIST_FIELDS);
        pbx.init.mockRejectedValue(new Error('портал не найден'));

        await expect(service.forDomain(DOMAIN)).rejects.toThrow(
            'портал не найден',
        );
    });

    it('«К исполнению» выключены на портале — их показателей в каталоге нет', async () => {
        const { service, view } = buildService(FIELDS_WITH_PLAN_DATE);

        const keys = (await service.forDomain(DOMAIN)).map(item => item.key);

        expect(view.read).toHaveBeenCalledWith(DOMAIN);
        expect(keys).toEqual(
            buildIndicatorCatalog(KPI_LIST_REPORT_COLUMNS).map(
                item => item.key,
            ),
        );
        expect(keys.some(key => DUE_KEYS.includes(key))).toBe(false);
    });

    it('включены и есть поле даты следующей коммуникации — четыре показателя «К исполнению» после сводных', async () => {
        const { service } = buildService(FIELDS_WITH_PLAN_DATE, true);

        const events = (await service.forDomain(DOMAIN)).filter(
            item => item.group === 'events',
        );

        expect(events.slice(2, 6)).toEqual([
            {
                key: 'ev:result_communication_due',
                group: 'events',
                name: 'К исполнению',
                factKey: null,
            },
            {
                key: 'ev:call_due',
                group: 'events',
                name: 'К исполнению: звонок',
                factKey: null,
            },
            {
                key: 'ev:site_due',
                group: 'events',
                name: 'К исполнению: заявка',
                factKey: null,
            },
            {
                key: 'ev:presentation_due',
                group: 'events',
                name: 'К исполнению: презентация',
                factKey: null,
            },
        ]);
    });

    it('весь состав передан явно (сохранение) — настройки портала не читаются', async () => {
        const { service, view } = buildService(FIELDS_WITH_PLAN_DATE, false);

        const keys = (
            await service.forDomain(DOMAIN, {
                dueEnabled: true,
                decisionCallsEnabled: false,
                tasksOverdueEnabled: false,
                takenToWorkEnabled: false,
                takenToWorkCommerceTypes: ['commerc', 'ip', 'fiz', 'layer'],
                sentToDecisionEnabled: false,
                tagColumns: [],
                clientTypeSplit: [],
            })
        ).map(item => item.key);

        expect(view.read).not.toHaveBeenCalled();
        expect(keys).toEqual(expect.arrayContaining(DUE_KEYS));
    });

    it('разрез по типу клиента без флага «в коммерцию» — флаг читается из настроек портала', async () => {
        const { service, view } = buildService(FIELDS_WITH_PLAN_DATE, false);
        const full = {
            dueEnabled: false,
            decisionCallsEnabled: false,
            tasksOverdueEnabled: false,
            takenToWorkEnabled: false,
            takenToWorkCommerceTypes: ['commerc', 'ip', 'fiz', 'layer'],
            sentToDecisionEnabled: false,
            tagColumns: [],
            clientTypeSplit: ['xo'],
        };

        await service.forDomain(DOMAIN, full);
        expect(view.read).toHaveBeenCalledTimes(1);

        await service.forDomain(DOMAIN, {
            ...full,
            clientTypeCommerceMerge: true,
        });
        expect(view.read).toHaveBeenCalledTimes(1);
    });
});
