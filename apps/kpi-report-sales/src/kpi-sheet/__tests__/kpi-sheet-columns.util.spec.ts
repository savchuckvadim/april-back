import { PLAN_INDICATORS } from '../../plans/constants/plan-indicators.const';
import type { EnabledPlanIndicator } from '../../plans/domain/enabled-plan-indicators.util';
import type { ReportRowColumn } from '../../report/lib/report-row.util';
import type { Filter, FilterInnerCode } from '../../shared/dto/kpi.dto';
import { KPI_SHEET_MERGED_EXCLUDED_CODES } from '../constants/kpi-sheet-app.const';
import { kpiSheetColumns } from '../rows/kpi-sheet-columns.util';

const action = (innerCode: FilterInnerCode, name: string): ReportRowColumn => ({
    kind: 'action',
    innerCode,
    name,
    action: { innerCode, name } as Filter,
});

const REPORT_COLUMNS: ReportRowColumn[] = [
    {
        kind: 'sum',
        innerCode: 'result_communication_plan',
        name: 'План',
        template: {} as Filter,
        sourceInnerCodes: [],
    },
    {
        kind: 'due',
        innerCode: 'call_due',
        name: 'К исполнению: звонок',
        template: {} as Filter,
    },
    action('call_plan', 'Запланирован Звонок'),
    action('call_done', 'Совершен Звонок'),
    action('call_done', 'Совершен Звонок'),
    action('presentation_plan', ' Запланирована Презентация'),
    action('presentation_done', 'Проведена Презентация'),
    {
        kind: 'breakdown',
        innerCode: 'presentation_done__ct__state',
        name: 'Проведена Презентация: бюджет',
        breakdown: {} as never,
    },
    {
        kind: 'tasks',
        innerCode: 'tasks_overdue',
        name: 'Просрочено (задачи)',
        template: {} as Filter,
    },
];

const indicator = (
    code: string,
    displayName = 'план',
): EnabledPlanIndicator => {
    const def = PLAN_INDICATORS.find(item => item.code === code);
    if (!def) throw new Error(code);
    return { ...def, displayName, periodType: 'month' };
};

describe('kpiSheetColumns', () => {
    it('порядок: 6 бакетов звонков, эфир, события «Сводного», просрочено на конец дня', () => {
        const columns = kpiSheetColumns({
            reportColumns: REPORT_COLUMNS,
            labels: {},
            planIndicators: [],
        });
        expect(columns.map(column => column.code)).toEqual([
            'call:all',
            'call:30',
            'call:60',
            'call:180',
            'call:300',
            'call:600',
            'air:minutes',
            'ev:call_due',
            'ev:presentation_plan',
            'ev:presentation_done',
            'ev:presentation_done__ct__state',
            'eod:tasks_open_overdue',
        ]);
        expect(columns[0].title).toBe('Наборов номера');
        // Пробел в начале названия действия отчёта не попадает в подпись.
        expect(columns[8].title).toBe('Запланирована Презентация');
        expect(columns[7].source).toEqual({
            kind: 'event',
            innerCode: 'call_due',
            due: true,
        });
    });

    it('свои названия портала — по коду колонки', () => {
        const columns = kpiSheetColumns({
            reportColumns: REPORT_COLUMNS,
            labels: {
                'call:30': 'Дозвоны',
                'ev:presentation_done': 'Встречи',
                'plan:presentations_done': 'Цель по встречам',
            },
            planIndicators: [indicator('presentations_done')],
        });
        const byCode = new Map(
            columns.map(column => [column.code, column.title]),
        );
        expect(byCode.get('call:30')).toBe('Дозвоны');
        expect(byCode.get('ev:presentation_done')).toBe('Встречи');
        expect(byCode.get('plan:presentations_done')).toBe('Цель по встречам');
    });

    it('план — вплотную перед фактом (события, бакет, эфир); «План: <подпись факта>»; финансов и чужих фактов нет', () => {
        const codes = kpiSheetColumns({
            reportColumns: REPORT_COLUMNS,
            labels: { 'ev:presentation_done': 'Встречи' },
            planIndicators: [
                indicator('presentations_done'),
                indicator('calls_over_30s'),
                indicator('airtime_minutes'),
                indicator('sales_monthly_amount'),
                // Факт calls_done — call_done: в «Сводном» его нет, нет и плана.
                indicator('calls_done'),
            ],
        });
        const list = codes.map(column => column.code);
        expect(list.indexOf('plan:presentations_done')).toBe(
            list.indexOf('ev:presentation_done') - 1,
        );
        expect(list.indexOf('plan:calls_over_30s')).toBe(
            list.indexOf('call:30') - 1,
        );
        expect(list.indexOf('plan:airtime_minutes')).toBe(
            list.indexOf('air:minutes') - 1,
        );
        expect(list).not.toContain('plan:sales_monthly_amount');
        expect(list).not.toContain('plan:calls_done');
        expect(
            codes.find(column => column.code === 'plan:presentations_done')
                ?.title,
        ).toBe('План: Встречи');
    });

    it('двойник состава «Сводного» фронта: сводные и звонковые действия вне листа', () => {
        expect([...KPI_SHEET_MERGED_EXCLUDED_CODES]).toEqual([
            'result_communication_plan',
            'result_communication_done',
            'call_plan',
            'call_done',
            'call_expired',
            'call_pound',
            'call_act_noresult_fail',
        ]);
    });
});
