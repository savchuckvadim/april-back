import { emptyKpiCallCounts } from '@lib/kpi-day-store';
import { airtimeMinutes, kpiSheetCells } from '../rows/kpi-sheet-cells.util';
import type {
    KpiSheetColumnSpec,
    KpiSheetUserDay,
} from '../types/kpi-sheet-app.type';

const COLUMNS: KpiSheetColumnSpec[] = [
    {
        code: 'call:all',
        title: 'Наборов',
        source: { kind: 'call', bucket: 'all' },
    },
    {
        code: 'call:60',
        title: '> минуты',
        source: { kind: 'call', bucket: 60 },
    },
    { code: 'air:minutes', title: 'Эфир, мин', source: { kind: 'air' } },
    {
        code: 'plan:presentations_done',
        title: 'План: Презентации',
        source: { kind: 'plan', planCode: 'presentations_done' },
    },
    {
        code: 'ev:presentation_done',
        title: 'Презентации',
        source: { kind: 'event', innerCode: 'presentation_done', due: false },
    },
    {
        code: 'ev:call_due',
        title: 'К исполнению',
        source: { kind: 'event', innerCode: 'call_due', due: true },
    },
    {
        code: 'eod:tasks_open_overdue',
        title: 'Просрочено',
        source: { kind: 'eod' },
    },
];

const day = (patch: Partial<KpiSheetUserDay> = {}): KpiSheetUserDay => ({
    kpi: new Map([
        ['presentation_done', 2],
        ['call_due', 4],
    ]),
    dueReady: true,
    calls: {
        ...emptyKpiCallCounts(),
        callsAll: 12,
        calls60: 3,
        secondsAll: 755,
    },
    plans: new Map([['presentations_done', 0.73]]),
    overdueEod: 0,
    ...patch,
});

describe('kpiSheetCells', () => {
    it('звонки по бакетам, эфир в минутах с одним знаком, план дробью, ноль — нулём', () => {
        expect(Object.fromEntries(kpiSheetCells(COLUMNS, day()))).toEqual({
            'call:all': 12,
            'call:60': 3,
            'air:minutes': 12.6,
            'plan:presentations_done': 0.73,
            'ev:presentation_done': 2,
            'ev:call_due': 4,
            'eod:tasks_open_overdue': 0,
        });
    });

    it('нет данных — пусто, не 0: телефония не готова, нет плана, нет снимка, нет истории «К исполнению»', () => {
        const cells = kpiSheetCells(
            COLUMNS,
            day({
                calls: null,
                plans: new Map([['presentations_done', null]]),
                overdueEod: null,
                dueReady: false,
                kpi: new Map(),
            }),
        );
        expect(Object.fromEntries(cells)).toEqual({
            'call:all': '',
            'call:60': '',
            'air:minutes': '',
            'plan:presentations_done': '',
            'ev:presentation_done': 0,
            'ev:call_due': '',
            'eod:tasks_open_overdue': '',
        });
    });

    it('эфир: секунды / 60 с округлением до десятых', () => {
        expect(airtimeMinutes(0)).toBe(0);
        expect(airtimeMinutes(59)).toBe(1);
        expect(airtimeMinutes(93)).toBe(1.6);
        expect(airtimeMinutes(3600)).toBe(60);
    });
});
