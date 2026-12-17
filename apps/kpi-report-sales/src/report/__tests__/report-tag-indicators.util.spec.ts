import type { ReportBreakdownFields } from '../lib/report-breakdown.util';
import { buildReportColumnsPlan } from '../lib/report-columns-plan.util';
import {
    countTagIndicator,
    tagIndicatorColumnsOf,
    tagIndicatorInnerCodes,
} from '../lib/report-tag-indicators.util';
import { tagRowOf } from '../lib/report-tag-rows.util';
import { resolveReportViewOptions } from '../lib/report-view-options';

/**
 * Колонки автоматических признаков KPI-отчёта (17.12.2026): «Взято в
 * работу» (всего, бюджет, коммерция) и «На решение» — за настройками
 * портала и только при поле «Признаки события» в списке KPI.
 */
const FIELDS: ReportBreakdownFields = {
    tags: { filterKey: 'PROPERTY_110', valueKeys: ['PROPERTY_110'] },
    clientType: { filterKey: 'PROPERTY_111', valueKeys: ['PROPERTY_111'] },
};

const ALL_COMMERCE = ['commerc', 'ip', 'fiz', 'layer'];

describe('report-tag-indicators.util — состав колонок', () => {
    it('настройки выключены — колонок нет', () => {
        expect(
            tagIndicatorColumnsOf(resolveReportViewOptions(), FIELDS),
        ).toEqual([]);
    });

    it('«Взято в работу»: всего, бюджет, коммерция; «На решение» — без разреза', () => {
        const columns = tagIndicatorColumnsOf(
            resolveReportViewOptions({
                takenToWorkEnabled: true,
                sentToDecisionEnabled: true,
            }),
            FIELDS,
        );

        expect(columns.map(column => [column.innerCode, column.name])).toEqual([
            ['taken_to_work', 'Взято в работу'],
            ['taken_to_work__ct__state', 'Взято в работу: бюджет'],
            ['taken_to_work__ct__commerc', 'Взято в работу: коммерсы'],
            ['sent_to_decision', 'На решение'],
        ]);
        expect(columns[1]?.clientTypes).toEqual(['state']);
        expect(columns[2]?.clientTypes).toEqual(ALL_COMMERCE);
    });

    it('без поля «Тип клиента» — только «всего»; без поля «Признаки события» — ничего', () => {
        const view = resolveReportViewOptions({ takenToWorkEnabled: true });

        expect(
            tagIndicatorColumnsOf(view, { tags: FIELDS.tags }).map(
                column => column.innerCode,
            ),
        ).toEqual(['taken_to_work']);
        expect(
            tagIndicatorColumnsOf(view, { clientType: FIELDS.clientType }),
        ).toEqual([]);
    });

    it('коммерция по настройке портала; мусор — все четыре', () => {
        const columns = (types: string[]) =>
            tagIndicatorColumnsOf(
                resolveReportViewOptions({
                    takenToWorkEnabled: true,
                    takenToWorkCommerceTypes: types,
                }),
                FIELDS,
            );

        expect(columns(['ip', 'fiz'])[2]?.clientTypes).toEqual(['ip', 'fiz']);
        expect(columns(['state', 'nope'])[2]?.clientTypes).toEqual(
            ALL_COMMERCE,
        );
    });

    it('коды колонок признака — для своих названий, выключаемых с настройкой', () => {
        expect(tagIndicatorInnerCodes('takenToWorkEnabled')).toEqual([
            'taken_to_work',
            'taken_to_work__ct__state',
            'taken_to_work__ct__commerc',
        ]);
        expect(tagIndicatorInnerCodes('sentToDecisionEnabled')).toEqual([
            'sent_to_decision',
        ]);
    });
});

describe('report-tag-indicators.util — счёт', () => {
    const [total, budget, commerce, decision] = tagIndicatorColumnsOf(
        resolveReportViewOptions({
            takenToWorkEnabled: true,
            sentToDecisionEnabled: true,
        }),
        FIELDS,
    );
    let elementId = 0;
    const row = (
        tags: string[],
        clientType: string | null,
        refs: Partial<{
            companyId: number;
            leadId: number;
            dealId: number;
        }> = {},
    ) =>
        tagRowOf({
            elementId: ++elementId,
            tags,
            clientType,
            companyId: refs.companyId ?? null,
            leadId: refs.leadId ?? null,
            dealId: refs.dealId ?? null,
        });
    const rows = [
        row(['taken_to_work'], 'state', { companyId: 1 }),
        // lead-to-work и отчёт по ХО об одной компании — один клиент.
        row(['taken_to_work'], 'layer', { companyId: 2, leadId: 9 }),
        row(['taken_to_work', 'law_forum'], 'layer', { companyId: 2 }),
        // Без компании — по лиду; без привязок — сама запись.
        row(['taken_to_work'], null, { leadId: 3 }),
        row(['taken_to_work'], null, { leadId: 3 }),
        row(['taken_to_work'], null),
        row(['sent_to_decision'], 'commerc', { companyId: 1, dealId: 5 }),
        row(['sent_to_decision'], 'commerc', { companyId: 1, dealId: 5 }),
        row(['sent_to_decision'], 'state', { companyId: 4, dealId: 6 }),
        row([], 'state', { companyId: 7 }),
    ];

    it('«Взято в работу» — различные клиенты (компания, без неё лид), корзины — по типу клиента', () => {
        expect(total && countTagIndicator(total, rows)).toBe(4);
        expect(budget && countTagIndicator(budget, rows)).toBe(1);
        expect(commerce && countTagIndicator(commerce, rows)).toBe(1);
    });

    it('«На решение» — различные сделки', () => {
        expect(decision && countTagIndicator(decision, rows)).toBe(2);
    });
});

describe('состав отчёта без настроек не меняется', () => {
    const LIST_FIELDS = [
        {
            code: 'sales_kpi_event_action',
            bitrixCamelId: 'PROPERTY_100',
            items: [{ code: 'done', name: 'Факт', bitrixId: 12 }],
        },
        {
            code: 'sales_kpi_event_type',
            bitrixCamelId: 'PROPERTY_101',
            items: [{ code: 'call', name: 'Звонок', bitrixId: 21 }],
        },
        { code: 'sales_kpi_tags', bitrixCamelId: 'PROPERTY_110' },
        { code: 'sales_kpi_client_type', bitrixCamelId: 'PROPERTY_111' },
    ];

    it('без «Взято в работу» и «На решение» — ни одной колонки признака', () => {
        const plan = buildReportColumnsPlan(
            LIST_FIELDS as never,
            resolveReportViewOptions(),
        );
        expect(plan.columns.some(column => column.kind === 'tag')).toBe(false);
        const withTags = buildReportColumnsPlan(
            LIST_FIELDS as never,
            resolveReportViewOptions({ sentToDecisionEnabled: true }),
        );
        expect(withTags.columns.map(column => column.innerCode)).toEqual([
            ...plan.columns.map(column => column.innerCode),
            'sent_to_decision',
        ]);
    });
});
