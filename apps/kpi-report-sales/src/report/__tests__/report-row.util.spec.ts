import type { Filter } from '../../shared/dto/kpi.dto';
import { reportDueColumns } from '../lib/report-due.util';
import { buildReportRow, reportRowColumns } from '../lib/report-row.util';
import { fieldItem } from './fixtures/kpi-list.fixture';

const PLAN = fieldItem('plan', 'План', 11);
const DONE = fieldItem('done', 'Факт', 12);

/** Действие отчёта с item'ами (шаблон для сводных колонок). */
function action(
    innerCode: Filter['innerCode'],
    code: Filter['code'],
    name: string,
    typeCode: string,
): Filter {
    return {
        innerCode,
        code,
        name,
        order: 0,
        actionItem: code.endsWith('_plan') ? PLAN : DONE,
        actionTypeItem: fieldItem(typeCode, typeCode, 21),
    } as Filter;
}

const REPORTED: Filter[] = [
    action('call_plan', 'call_plan', 'План Звонок', 'call'),
    action('call_done', 'call_done', 'Звонок', 'call'),
    action('site_plan', 'site_plan', 'План Заявка', 'site'),
    action('site_done', 'site_done', 'Заявка', 'site'),
    action(
        'presentation_plan',
        'presentation_plan',
        'План Презентация',
        'presentation',
    ),
    action(
        'presentation_done',
        'presentation_done',
        'Презентация',
        'presentation',
    ),
    action('ev_offer_act_send', 'ev_offer_act_send', 'КП', 'ev_offer'),
];

const DUE_FIELDS = {
    planDate: { filterKey: 'PROPERTY_104', valueKeys: ['PROPERTY_104'] },
    eventType: { filterKey: 'PROPERTY_101', valueKeys: ['PROPERTY_101'] },
};

const USER = { ID: '7', NAME: 'Иван', LAST_NAME: 'Иванов' };

describe('report-row.util: колонки строки', () => {
    it('сводные первыми, затем «К исполнению», затем действия в порядке отчёта', () => {
        const columns = reportRowColumns(
            REPORTED,
            reportDueColumns(REPORTED, DUE_FIELDS),
        );

        expect(
            columns.map(column => `${column.kind}:${column.innerCode}`),
        ).toEqual([
            'sum:result_communication_plan',
            'sum:result_communication_done',
            'due:result_communication_due',
            'due:call_due',
            'due:site_due',
            'due:presentation_due',
            ...REPORTED.map(entry => `action:${entry.innerCode}`),
        ]);
    });

    it('без «К исполнению» — только сводные и действия; без звонка нет и сводных', () => {
        expect(
            reportRowColumns(REPORTED, []).map(column => column.innerCode),
        ).toEqual([
            'result_communication_plan',
            'result_communication_done',
            ...REPORTED.map(entry => entry.innerCode),
        ]);
        expect(
            reportRowColumns(REPORTED.slice(4), []).map(
                column => column.innerCode,
            ),
        ).toEqual([
            'presentation_plan',
            'presentation_done',
            'ev_offer_act_send',
        ]);
    });
});

describe('report-row.util: строка сотрудника', () => {
    const totals: Record<string, number> = {
        call_plan: 3,
        call_done: 2,
        site_plan: 2,
        site_done: 1,
        presentation_plan: 1,
        presentation_done: 4,
    };
    const due: Record<string, number> = {
        result_communication_due: 5,
        call_due: 2,
        site_due: 1,
        presentation_due: 2,
    };
    const row = buildReportRow(
        USER,
        reportRowColumns(REPORTED, reportDueColumns(REPORTED, DUE_FIELDS)),
        {
            actionCount: entry => totals[entry.code] ?? 0,
            dueCount: innerCode => due[innerCode] ?? 0,
        },
    );
    const byId = new Map(row.kpi.map(kpi => [kpi.id, kpi]));

    it('пользователь и имя — как раньше; KPI на каждую колонку, нули при пустом счётчике', () => {
        expect(row.id).toBe(7);
        expect(row.user).toBe(USER);
        expect(row.userName).toBe('Иван Иванов');
        expect(row.kpi).toHaveLength(13);
        expect(byId.get('ev_offer_act_send')?.count).toBe(0);
    });

    it('«План» и «Результативные» — звонок + заявка + презентация', () => {
        expect(byId.get('result_communication_plan')?.count).toBe(6);
        expect(byId.get('result_communication_done')?.count).toBe(7);
    });

    it('сводные и «К исполнению» берут поля действия-шаблона со своими кодом и названием', () => {
        const plan = byId.get('result_communication_plan');
        expect(plan?.action).toEqual({
            ...REPORTED[0],
            innerCode: 'result_communication_plan',
            name: 'План',
        });
        const dueTotal = byId.get('result_communication_due');
        expect(dueTotal?.count).toBe(5);
        expect(dueTotal?.action.name).toBe('К исполнению');
        expect(dueTotal?.action.actionItem).toBe(PLAN);
        expect(byId.get('call_due')?.action.name).toBe('К исполнению: звонок');
        expect(byId.get('call_plan')?.action).toBe(REPORTED[0]);
    });
});
