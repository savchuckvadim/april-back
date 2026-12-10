import type { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import type { ReportGetFiltersDto } from '../dto/kpi-report-request.dto';
import {
    buildReportActions,
    findKpiListReportFields,
    isQueriedReportAction,
    reportEventColumns,
    reportEventColumnsOfList,
} from '../lib/report-actions.util';
import { ReportKpiUseCase } from '../use-cases/kpi-report.use-case';
import {
    fieldItem,
    KPI_LIST_FIELDS,
    KPI_LIST_REPORT_COLUMNS,
    listField,
} from './fixtures/kpi-list.fixture';

const [ACTION_FIELD, TYPE_FIELD] = KPI_LIST_FIELDS;

/** Поле даты следующей коммуникации — без него «К исполнению» не считается. */
const PLAN_DATE_FIELD = listField('sales_kpi_plan_date', 'PROPERTY_104');

/** Расчёт отчёта на фикстуре: каждая команда батча отвечает «1». */
async function reportOnFixture() {
    const api = {
        addCmdBatch: jest.fn<void, [string, string, Record<string, unknown>]>(),
        callBatchWithConcurrency: jest.fn(() => {
            const keys = api.addCmdBatch.mock.calls.map(call => call[0]);
            const totals = Object.fromEntries(keys.map(key => [key, 1]));
            const chunk = {
                result: Object.fromEntries(keys.map(key => [key, []])),
                result_total: totals,
                result_error: [],
                result_next: [],
            } as unknown as IBitrixBatchResponseResult;
            return Promise.resolve([chunk]);
        }),
    };
    const pbx = {
        init: jest.fn(() =>
            Promise.resolve({
                portal: { id: 1 },
                bitrix: { api },
                PortalModel: {
                    getHook: () => 'https://hook',
                    getListByCode: (code: string) =>
                        code === 'sales_kpi'
                            ? { bitrixId: '55', bitrixfields: KPI_LIST_FIELDS }
                            : undefined,
                },
            }),
        ),
    };
    const useCase = new ReportKpiUseCase();
    await useCase.init('example.bitrix24.ru', pbx as never);
    return useCase.generateKpiReport({
        dateFrom: '2026-06-01',
        dateTo: '2026-06-30',
        departament: [{ ID: '1', NAME: 'Иван', LAST_NAME: 'Иванов' }],
    } as ReportGetFiltersDto);
}

describe('report-actions.util: поля списка KPI', () => {
    it('находит поля действия, типа, ответственного и даты по коду', () => {
        const found = findKpiListReportFields(KPI_LIST_FIELDS);

        expect(found.eventAction).toBe(ACTION_FIELD);
        expect(found.eventActionType).toBe(TYPE_FIELD);
        expect(found.actionId).toBe('PROPERTY_100');
        expect(found.actionTypeId).toBe('PROPERTY_101');
        expect(found.eventResponsibleId).toBe('PROPERTY_102');
        expect(found.dateFieldForHookFrom).toBe('>PROPERTY_103');
        expect(found.dateFieldForHookTo).toBe('<PROPERTY_103');
    });

    it('нет списка или полей — пусто, без падения', () => {
        expect(findKpiListReportFields(undefined)).toMatchObject({
            eventAction: null,
            eventActionType: null,
            due: {},
        });
        // Привязки к CRM отчёту не нужны: «К исполнению» считает записи, не клиентов.
        expect(
            findKpiListReportFields([listField('sales_kpi_crm', 'PROPERTY_9')]),
        ).toMatchObject({
            eventAction: null,
            eventActionType: null,
            due: {},
        });
    });

    it('поля «К исполнению»: дата следующей коммуникации и тип события — ключами фильтра и значения', () => {
        expect(findKpiListReportFields(KPI_LIST_FIELDS).due).toEqual({
            eventType: {
                filterKey: 'PROPERTY_101',
                valueKeys: ['PROPERTY_101'],
            },
        });
        expect(
            findKpiListReportFields([...KPI_LIST_FIELDS, PLAN_DATE_FIELD]).due
                .planDate,
        ).toEqual({ filterKey: 'PROPERTY_104', valueKeys: ['PROPERTY_104'] });
    });
});

describe('report-actions.util: действия отчёта', () => {
    it('нераспознанные сочетания отброшены, порядок — по order колонок отчёта', () => {
        const actions = buildReportActions(
            ACTION_FIELD.items,
            TYPE_FIELD.items,
        );

        expect(actions.map(action => action.code)).toEqual([
            'xo_plan',
            'call_plan',
            'xo_done',
            'call_done',
            'site_plan',
            'site_done',
            'presentation_plan',
            'presentation_done',
            'presentation_uniq_plan',
            'presentation_uniq_done',
            'ev_offer_act_send',
            'ev_success_done',
            'ev_fail_done',
        ]);
    });

    it('нет действий или типов — пусто', () => {
        expect(buildReportActions([], TYPE_FIELD.items)).toEqual([]);
        expect(buildReportActions(ACTION_FIELD.items, [])).toEqual([]);
    });

    it('из «Звонков» запрашиваются только call_plan и call_done, остальное — всё', () => {
        expect(
            isQueriedReportAction({ innerCode: 'call_plan', code: 'xo_plan' }),
        ).toBe(false);
        expect(
            isQueriedReportAction({
                innerCode: 'call_plan',
                code: 'call_plan',
            }),
        ).toBe(true);
        expect(
            isQueriedReportAction({
                innerCode: 'presentation_done',
                code: 'presentation_done',
            }),
        ).toBe(true);
    });
});

describe('report-actions.util: колонки таблицы событий', () => {
    it('колонки — как в отчёте: «План» и «Результативные» первыми, звонок один раз', () => {
        expect(reportEventColumnsOfList(KPI_LIST_FIELDS)).toMatchObject(
            KPI_LIST_REPORT_COLUMNS,
        );
    });

    it('совпадают с колонками строки, которую собирает ReportKpiUseCase', async () => {
        const report = await reportOnFixture();

        expect(
            report[0].kpi.map(kpi => ({
                innerCode: kpi.id,
                name: kpi.action.name,
            })),
        ).toMatchObject(KPI_LIST_REPORT_COLUMNS);
    });

    it('без звонков нет и «Плана»/«Результативных»: им не из чего взять название', () => {
        const actions = buildReportActions(
            [fieldItem('done', 'Факт', 12)],
            [fieldItem('presentation', 'Презентация', 23)],
        );

        expect(reportEventColumns(actions)).toMatchObject([
            { innerCode: 'presentation_done', name: ' Презентация' },
        ]);
    });

    it('портал без списка KPI или без поля действия — колонок нет', () => {
        expect(reportEventColumnsOfList(undefined)).toEqual([]);
        expect(reportEventColumnsOfList([TYPE_FIELD])).toEqual([]);
    });
});

describe('report-actions.util: колонки «К исполнению»', () => {
    const DUE_COLUMNS = [
        { innerCode: 'result_communication_due', name: 'К исполнению' },
        { innerCode: 'call_due', name: 'К исполнению: звонок' },
        { innerCode: 'site_due', name: 'К исполнению: заявка' },
        { innerCode: 'presentation_due', name: 'К исполнению: презентация' },
    ];

    it('выключены на портале — колонок нет даже с полем даты следующей коммуникации', () => {
        expect(
            reportEventColumnsOfList([...KPI_LIST_FIELDS, PLAN_DATE_FIELD]),
        ).toMatchObject(KPI_LIST_REPORT_COLUMNS);
    });

    it('включены, но поля даты следующей коммуникации нет — считать нечего, колонок нет', () => {
        expect(
            reportEventColumnsOfList(KPI_LIST_FIELDS, { dueEnabled: true }),
        ).toMatchObject(KPI_LIST_REPORT_COLUMNS);
    });

    it('включены и поле есть — сводная и по группам сразу после «Результативных», действия без изменений', () => {
        const columns = reportEventColumnsOfList(
            [...KPI_LIST_FIELDS, PLAN_DATE_FIELD],
            { dueEnabled: true },
        );

        expect(columns.slice(0, 2)).toMatchObject(
            KPI_LIST_REPORT_COLUMNS.slice(0, 2),
        );
        expect(columns.slice(2, 6)).toMatchObject(DUE_COLUMNS);
        expect(columns.slice(6)).toMatchObject(
            KPI_LIST_REPORT_COLUMNS.slice(2),
        );
    });

    it('группа без колонки «План» на портале не получает и «К исполнению»; уникальные презентации не входят', () => {
        const columns = reportEventColumnsOfList(
            [
                listField('sales_kpi_event_action', 'PROPERTY_100', [
                    fieldItem('plan', 'План', 11),
                    fieldItem('done', 'Факт', 12),
                ]),
                listField('sales_kpi_event_type', 'PROPERTY_101', [
                    fieldItem('call', 'Звонок', 22),
                    fieldItem('presentation_uniq', 'Уникальная', 24),
                ]),
                PLAN_DATE_FIELD,
            ],
            { dueEnabled: true },
        );

        expect(columns.map(column => column.innerCode)).toEqual([
            'result_communication_plan',
            'result_communication_done',
            'result_communication_due',
            'call_due',
            'call_plan',
            'call_done',
            'presentation_uniq_plan',
            'presentation_uniq_done',
        ]);
    });
});
