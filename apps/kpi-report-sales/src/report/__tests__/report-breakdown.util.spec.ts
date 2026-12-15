import type { Filter, FilterInnerCode } from '../../shared/dto/kpi.dto';
import {
    breakdownRowOf,
    countBreakdownColumn,
    type ReportBreakdownFields,
    type ReportBreakdownRow,
} from '../lib/report-breakdown.util';
import { withExtraColumns } from '../lib/report-extra-columns.util';
import { reportRowColumns } from '../lib/report-row.util';

const action = (innerCode: FilterInnerCode, name: string): Filter =>
    ({
        innerCode,
        code: innerCode,
        name,
        order: 0,
        actionItem: { bitrixId: 1, code: 'done', name: 'done' },
        actionTypeItem: { bitrixId: 2, code: 'call', name: 'call' },
    }) as unknown as Filter;

const REPORTED = [
    action('call_plan', 'План Звонок'),
    action('call_done', 'Звонок'),
    action('presentation_done', ' Презентация'),
];

const FIELDS: ReportBreakdownFields = {
    tags: { filterKey: 'PROPERTY_200', valueKeys: ['PROPERTY_200'] },
    clientType: { filterKey: 'PROPERTY_201', valueKeys: ['PROPERTY_201'] },
};

const codesOf = (
    breakdowns: Parameters<typeof withExtraColumns>[1]['breakdowns'],
    fields: ReportBreakdownFields = FIELDS,
    tasksOverdue = false,
): string[] =>
    withExtraColumns(reportRowColumns(REPORTED, []), {
        breakdowns,
        fields,
        tasksOverdue,
    }).map(column => column.innerCode);

describe('withExtraColumns: подколонки и «Просрочено (задачи)»', () => {
    it('без настроек — те же колонки', () => {
        expect(codesOf({})).toEqual(
            reportRowColumns(REPORTED, []).map(column => column.innerCode),
        );
    });

    it('признак и разрез вплотную за показателем, разрез подколонки признака — за ней', () => {
        const codes = codesOf({
            tagColumns: [
                {
                    tag: 'taken_to_work',
                    title: 'Взят в работу',
                    indicators: ['call_done'],
                },
            ],
            clientTypeSplit: ['call_done__tag__taken_to_work'],
        });
        const at = codes.indexOf('call_done');
        expect(codes.slice(at, at + 5)).toEqual([
            'call_done',
            'call_done__tag__taken_to_work',
            'call_done__tag__taken_to_work__ct__state',
            'call_done__tag__taken_to_work__ct__commerc',
            'call_done__tag__taken_to_work__ct__other',
        ]);
    });

    it('сводная получает подколонку; её источник — состав из запрошенных действий (заявки на портале нет)', () => {
        const columns = withExtraColumns(reportRowColumns(REPORTED, []), {
            breakdowns: { clientTypeSplit: ['result_communication_done'] },
            fields: FIELDS,
            tasksOverdue: false,
        });
        const state = columns.find(
            column =>
                column.innerCode === 'result_communication_done__ct__state',
        );
        expect(state?.kind).toBe('breakdown');
        expect(
            state?.kind === 'breakdown' && state.breakdown.sourceInnerCodes,
        ).toEqual(['call_done', 'presentation_done']);
        expect(state?.name).toBe('Результативные: бюджет');
    });

    it('нет поля признаков или типа клиента — их подколонок нет', () => {
        const codes = codesOf(
            {
                tagColumns: [
                    {
                        tag: 'law_forum',
                        title: 'Юрфорум',
                        indicators: ['call_done'],
                    },
                ],
                clientTypeSplit: ['call_done'],
            },
            { tags: FIELDS.tags },
        );
        expect(codes).toContain('call_done__tag__law_forum');
        expect(codes.some(code => code.includes('__ct__'))).toBe(false);
    });

    it('название подколонки признака — показатель и название признака', () => {
        const columns = withExtraColumns(reportRowColumns(REPORTED, []), {
            breakdowns: {
                tagColumns: [
                    {
                        tag: 'law_forum',
                        title: 'Юрфорум',
                        indicators: ['presentation_done'],
                    },
                ],
            },
            fields: FIELDS,
            tasksOverdue: false,
        });
        expect(
            columns.find(
                column =>
                    column.innerCode === 'presentation_done__tag__law_forum',
            )?.name,
        ).toBe('Презентация в т. ч. Юрфорум');
    });

    it('«Просрочено (задачи)» — последней колонкой', () => {
        const codes = codesOf({}, FIELDS, true);
        expect(codes[codes.length - 1]).toBe('tasks_overdue');
    });
});

describe('счёт подколонок по записям', () => {
    const rows: ReportBreakdownRow[] = [
        breakdownRowOf(
            {
                PROPERTY_200: { 1: 'taken_to_work', 2: 'law_forum' },
                PROPERTY_201: { 3: 'state' },
            },
            FIELDS,
        ),
        breakdownRowOf(
            { PROPERTY_200: ['taken_to_work'], PROPERTY_201: 'commerc' },
            FIELDS,
        ),
        breakdownRowOf({ PROPERTY_201: { 4: 'ip' } }, FIELDS),
        breakdownRowOf({}, FIELDS),
    ];
    const bySource = new Map<FilterInnerCode, ReportBreakdownRow[]>([
        ['call_done', rows],
    ]);
    const column = (
        tag: string | null,
        bucket: 'state' | 'commerc' | 'other' | 'unset' | null,
        commerceMerged = false,
    ) => ({
        innerCode: 'call_done__x' as FilterInnerCode,
        name: '',
        template: REPORTED[1],
        sourceInnerCodes: ['call_done', 'site_done'] as FilterInnerCode[],
        tag,
        bucket,
        commerceMerged,
    });

    it('многозначные признаки и тип клиента из ответа Битрикса', () => {
        expect(rows[0]).toEqual({
            tags: ['taken_to_work', 'law_forum'],
            clientType: 'state',
        });
        expect(rows[3]).toEqual({ tags: [], clientType: null });
    });

    it('признак, корзина и их сочетание; нет записей источника — 0', () => {
        expect(
            countBreakdownColumn(column('taken_to_work', null), bySource),
        ).toBe(2);
        expect(countBreakdownColumn(column(null, 'other'), bySource)).toBe(2);
        expect(
            countBreakdownColumn(column('taken_to_work', 'commerc'), bySource),
        ).toBe(1);
        expect(countBreakdownColumn(column('absent', null), bySource)).toBe(0);
    });

    it('«ИП, физлица, адвокаты — в коммерцию»: ИП — в коммерсах, пустой тип — «тип не задан»; сумма корзин = показатель', () => {
        const count = (bucket: 'state' | 'commerc' | 'unset') =>
            countBreakdownColumn(column(null, bucket, true), bySource);
        expect(count('state')).toBe(1);
        expect(count('commerc')).toBe(2);
        expect(count('unset')).toBe(1);
        expect(count('state') + count('commerc') + count('unset')).toBe(
            rows.length,
        );
        // Выключено — как раньше: ИП и пусто — «прочие».
        expect(countBreakdownColumn(column(null, 'commerc'), bySource)).toBe(1);
    });
});

describe('разрез по типу клиента с настройкой «в коммерцию»', () => {
    it('подколонки: бюджет, коммерсы, тип не задан (вместо «прочих»)', () => {
        const columns = withExtraColumns(reportRowColumns(REPORTED, []), {
            breakdowns: {
                clientTypeSplit: ['call_done'],
                clientTypeCommerceMerge: true,
            },
            fields: FIELDS,
            tasksOverdue: false,
        });
        const at = columns.findIndex(item => item.innerCode === 'call_done');
        expect(
            columns
                .slice(at + 1, at + 4)
                .map(item => [item.innerCode, item.name]),
        ).toEqual([
            ['call_done__ct__state', 'Звонок: бюджет'],
            ['call_done__ct__commerc', 'Звонок: коммерсы'],
            ['call_done__ct__unset', 'Звонок: тип не задан'],
        ]);
    });
});
