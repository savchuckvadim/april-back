import {
    emptyKpiCallCounts,
    type KpiEventFactRecord,
} from '@lib/kpi-day-store';
import type { ReportColumnsPlan } from '../../report/lib/report-columns-plan.util';
import type { Filter } from '../../shared/dto/kpi.dto';
import {
    KpiSheetDayRowsBuilder,
    kpiSheetUserName,
} from '../rows/kpi-sheet-day-rows.builder';
import type { KpiSheetFacts } from '../rows/kpi-sheet-day-data.reader';
import type { KpiSheetColumnSpec } from '../types/kpi-sheet-app.type';

const DOMAIN = 'alfacentr.bitrix24.ru';
const TODAY = '2026-12-21';
const NOW = new Date('2026-12-20T22:00:00.000Z');
const RETRY = { retryFailedTopUp: true };

/** Отчёт с одной колонкой — «Проведена презентация». */
const presentation = {
    innerCode: 'presentation_done',
    name: 'Проведена Презентация',
    actionItem: { code: 'done' },
    actionTypeItem: { code: 'presentation' },
} as unknown as Filter;
const PLAN = {
    reported: [presentation],
    actions: [presentation],
    dueColumns: [],
    eventAction: { items: [] },
    eventActionType: { items: [] },
    columns: [
        {
            kind: 'action',
            innerCode: 'presentation_done',
            name: 'Проведена Презентация',
            action: presentation,
        },
    ],
} as unknown as ReportColumnsPlan;

const COLUMNS: KpiSheetColumnSpec[] = [
    {
        code: 'call:all',
        title: 'Наборов',
        source: { kind: 'call', bucket: 'all' },
    },
    {
        code: 'ev:presentation_done',
        title: 'Презентации',
        source: { kind: 'event', innerCode: 'presentation_done', due: false },
    },
    {
        code: 'plan:presentations_done',
        title: 'План',
        source: { kind: 'plan', planCode: 'presentations_done' },
    },
    {
        code: 'eod:tasks_open_overdue',
        title: 'Просрочено',
        source: { kind: 'eod' },
    },
];

const fact = (responsibleId: number, eventDay: string): KpiEventFactRecord => ({
    elementId: responsibleId * 100,
    eventAt: `${eventDay} 10:00:00`,
    eventDay,
    planDay: null,
    responsibleId,
    eventType: 'presentation',
    eventAction: 'done',
    clientType: null,
    tags: [],
    companyId: null,
    leadId: null,
    dealId: null,
});

const setup = (
    options: {
        storeEnabled?: boolean;
        ready?: string[];
        retry?: { days: string[]; reason: string };
    } = {},
) => {
    const retry = options.retry;
    const ctx = {
        domain: DOMAIN,
        portalId: 1n,
        storeEnabled: options.storeEnabled ?? true,
        plansByDay: true,
        plan: PLAN,
        columns: COLUMNS,
        planCodes: ['presentations_done'],
        roster: [
            { ID: '7', NAME: 'Анна', LAST_NAME: 'Тестова' },
            { ID: '8', NAME: 'Пётр', LAST_NAME: '' },
        ],
    };
    const ready = new Set(options.ready ?? ['2026-12-19', '2026-12-20']);
    const facts: KpiSheetFacts = {
        events: new Map([
            ['2026-12-19', [fact(7, '2026-12-19'), fact(7, '2026-12-19')]],
            ['2026-12-20', [fact(9, '2026-12-20')]],
        ]),
        planned: new Map(),
        calls: new Map([
            [
                '2026-12-19',
                new Map([[7, { ...emptyKpiCallCounts(), callsAll: 5 }]]),
            ],
        ]),
        overdue: new Map([['2026-12-19', new Map([[7, 2]])]]),
        plans: {
            from: '2026-12-19',
            to: '2026-12-20',
            users: [
                {
                    userId: 7,
                    values: [
                        {
                            code: 'presentations_done',
                            plan: 1.5,
                            days: [
                                { day: '2026-12-19', plan: 0.75 },
                                { day: '2026-12-20', plan: null },
                            ],
                        },
                    ],
                },
            ],
        },
        extraUserIds: [9],
    };
    const contexts = { read: jest.fn(() => Promise.resolve(ctx)) };
    const readiness = {
        check: jest.fn((_d: string, _p: bigint, days: readonly string[]) =>
            Promise.resolve({
                days: new Map(
                    days.map(day => [
                        day,
                        {
                            events: ready.has(day),
                            notReady: ready.has(day) ? null : 'day_not_ready',
                            calls: day === '2026-12-19',
                            dueReady: true,
                        },
                    ]),
                ),
                retry: retry ?? null,
            }),
        ),
    };
    const data = { read: jest.fn(() => Promise.resolve(facts)) };
    const user = {
        get: jest.fn(() =>
            Promise.resolve({
                result: [
                    { ID: '9', NAME: 'Уволенный', LAST_NAME: 'Сотрудник' },
                ],
            }),
        ),
    };
    const pbx = { init: jest.fn(() => Promise.resolve({ bitrix: { user } })) };
    const builder = new KpiSheetDayRowsBuilder(
        contexts as never,
        readiness as never,
        data as never,
        pbx as never,
    );
    return { builder, data, user, pbx, readiness };
};

describe('KpiSheetDayRowsBuilder', () => {
    it('строки «день × сотрудник»: события из хранилища, звонки, план дня, снимок', async () => {
        const { builder } = setup();
        const build = await builder.build(
            DOMAIN,
            ['2026-12-19', '2026-12-20'],
            TODAY,
            NOW,
            RETRY,
        );
        const anna = build.table.rows.find(
            row => row.day === '2026-12-19' && row.userId === 7,
        );
        expect(Object.fromEntries(anna?.cells ?? [])).toEqual({
            'call:all': 5,
            'ev:presentation_done': 2,
            'plan:presentations_done': 0.75,
            'eod:tasks_open_overdue': 2,
        });
        const petr = build.table.rows.find(
            row => row.day === '2026-12-19' && row.userId === 8,
        );
        // Телефония дня готова, звонков нет — 0; плана нет — пусто;
        // снимка нет — null (существующую ячейку не трогать).
        expect(Object.fromEntries(petr?.cells ?? [])).toEqual({
            'call:all': 0,
            'ev:presentation_done': 0,
            'plan:presentations_done': '',
            'eod:tasks_open_overdue': null,
        });
        expect(petr?.userName).toBe('Пётр');
        expect(build.days.get('2026-12-19')).toEqual({ ok: true, rows: 2 });
    });

    it('уволенный (вне ростера) — только в день своей работы, имя из Битрикса', async () => {
        const { builder, user } = setup();
        const build = await builder.build(
            DOMAIN,
            ['2026-12-19', '2026-12-20'],
            TODAY,
            NOW,
            RETRY,
        );
        const ids = (day: string) =>
            build.table.rows
                .filter(row => row.day === day)
                .map(row => row.userId);
        expect(ids('2026-12-19')).toEqual([7, 8]);
        expect(ids('2026-12-20')).toEqual([7, 8, 9]);
        const fired = build.table.rows.find(row => row.userId === 9);
        expect(fired?.userName).toBe('Уволенный Сотрудник');
        // Телефония дня не готова — звонки null (не трогать).
        expect(fired?.cells.get('call:all')).toBeNull();
        expect(user.get).toHaveBeenCalledTimes(1);
    });

    it('день не готов — пропуск с причиной, в Битрикс за числами не ходим', async () => {
        const { builder, data } = setup({ ready: ['2026-12-20'] });
        const build = await builder.build(
            DOMAIN,
            ['2026-12-19', '2026-12-20'],
            TODAY,
            NOW,
            RETRY,
        );
        expect(build.days.get('2026-12-19')).toEqual({
            ok: false,
            error: 'day_not_ready',
        });
        expect(data.read).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ days: ['2026-12-20'] }),
        );
    });

    it('хранилище выключено — все дни с причиной, ничего не читается', async () => {
        const { builder, data } = setup({ storeEnabled: false });
        const build = await builder.build(
            DOMAIN,
            ['2026-12-20'],
            TODAY,
            NOW,
            RETRY,
        );
        expect(build.table.rows).toEqual([]);
        expect(build.days.get('2026-12-20')).toEqual({
            ok: false,
            error: 'store_off',
        });
        expect(data.read).not.toHaveBeenCalled();
    });

    it('имя менеджера без «undefined»; пустое — по id', () => {
        expect(
            kpiSheetUserName({ ID: '7', NAME: 'Анна', LAST_NAME: 'Тестова' }),
        ).toBe('Анна Тестова');
        expect(
            kpiSheetUserName({
                ID: '8',
                NAME: 'Пётр',
                LAST_NAME: undefined as unknown as string,
            }),
        ).toBe('Пётр');
        expect(kpiSheetUserName({ ID: '9', NAME: ' ', LAST_NAME: '' })).toBe(
            'Сотрудник 9',
        );
    });

    it('дочитка не удалась — повтор из готовности передаётся в сборку, готовые дни собраны', async () => {
        const retry = {
            days: ['2026-12-19'],
            reason: 'дочитка (events) — partial',
        };
        const { builder, data } = setup({ ready: ['2026-12-20'], retry });
        const build = await builder.build(
            DOMAIN,
            ['2026-12-19', '2026-12-20'],
            TODAY,
            NOW,
            RETRY,
        );
        expect(build.retry).toEqual(retry);
        expect(build.days.get('2026-12-20')).toEqual({ ok: true, rows: 3 });
        expect(data.read).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ days: ['2026-12-20'] }),
        );
        const none = setup({ ready: [], retry });
        expect(
            (
                await none.builder.build(
                    DOMAIN,
                    ['2026-12-19'],
                    TODAY,
                    NOW,
                    RETRY,
                )
            ).retry,
        ).toEqual(retry);
    });

    it('параметры готовности уходят в проверку как есть', async () => {
        const { builder, readiness } = setup();
        await builder.build(DOMAIN, ['2026-12-20'], TODAY, NOW, {
            retryFailedTopUp: false,
        });
        expect(readiness.check).toHaveBeenCalledWith(
            DOMAIN,
            1n,
            ['2026-12-20'],
            TODAY,
            NOW,
            { retryFailedTopUp: false },
        );
    });
});
