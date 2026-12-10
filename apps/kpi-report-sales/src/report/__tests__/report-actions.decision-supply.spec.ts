import type { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import type { IField } from '@lib/portal-lib/portal/interfaces/portal.interface';
import type { ReportGetFiltersDto } from '../dto/kpi-report-request.dto';
import {
    buildReportActions,
    isQueriedReportAction,
    reportEventColumnsOfList,
} from '../lib/report-actions.util';
import type { ReportViewOptions } from '../lib/report-view-options';
import { ReportKpiUseCase } from '../use-cases/kpi-report.use-case';
import { fieldItem, listField } from './fixtures/kpi-list.fixture';

/**
 * Звонки по решению отдельными колонками «в т. ч.» (настройка портала
 * report_view_decision_calls) и колонка «Поставка» (ev_supply × done, без
 * настройки). Решение владельца 09.12.2026: звонок по решению остаётся в
 * «Звонке», «Плане» и «Результативных» — сводные цифры не меняются.
 */

const CALL_IN_PROGRESS_ID = 30;
const SUPPLY_ID = 31;

const ACTION_FIELD = listField('sales_kpi_event_action', 'PROPERTY_100', [
    fieldItem('plan', 'План', 11),
    fieldItem('done', 'Факт', 12),
    fieldItem('act_send', 'Отправлено', 13),
]);

/** Портал со звонком, звонком по решению, КП, поставкой и продажей. */
const FIELDS: IField[] = [
    ACTION_FIELD,
    listField('sales_kpi_event_type', 'PROPERTY_101', [
        fieldItem('call', 'Звонок', 22),
        fieldItem('call_in_progress', 'Звонок по решению', CALL_IN_PROGRESS_ID),
        fieldItem('presentation', 'Презентация', 23),
        fieldItem('ev_offer', 'КП', 25),
        fieldItem('ev_supply', 'Поставка', SUPPLY_ID),
        fieldItem('ev_success', 'Продажа', 26),
    ]),
    listField('sales_kpi_responsible', 'PROPERTY_102'),
    listField('sales_kpi_event_date', 'PROPERTY_103'),
];

const DECISION_ON: ReportViewOptions = { decisionCallsEnabled: true };

const codesOf = (fields: IField[], options?: ReportViewOptions): string[] =>
    reportEventColumnsOfList(fields, options).map(column => column.innerCode);

describe('колонка «Поставка»', () => {
    it('ev_supply × done — колонка «Поставка» после документов и до продажи, без настройки', () => {
        expect(codesOf(FIELDS)).toEqual([
            'result_communication_plan',
            'result_communication_done',
            'call_plan',
            'call_done',
            'presentation_plan',
            'presentation_done',
            'ev_offer_act_send',
            'ev_supply_done',
            'ev_success_done',
        ]);
        const supply = reportEventColumnsOfList(FIELDS).find(
            column => column.innerCode === 'ev_supply_done',
        );
        expect(supply?.name).toBe('Поставка');
    });

    it('план и «отправлено» у поставки колонок не дают', () => {
        const actions = buildReportActions(ACTION_FIELD.items, [
            fieldItem('ev_supply', 'Поставка', SUPPLY_ID),
        ]);
        expect(actions.map(action => action.code)).toEqual(['ev_supply_done']);
    });

    it('портал без типа «Поставка» — колонки нет', () => {
        const [, typeField, ...rest] = FIELDS;
        const withoutSupply = [
            ACTION_FIELD,
            {
                ...typeField,
                items: typeField.items.filter(
                    item => item.code !== 'ev_supply',
                ),
            },
            ...rest,
        ];
        expect(codesOf(withoutSupply)).not.toContain('ev_supply_done');
    });
});

describe('звонки по решению отдельно: колонки', () => {
    it('выключено — колонок нет, звонок по решению только в группе «Звонок»', () => {
        const codes = codesOf(FIELDS);
        expect(codes).not.toContain('call_in_progress_plan');
        expect(codes).not.toContain('call_in_progress_done');
    });

    it('включено — пара «План Звонок по решению» / «Звонок по решению» сразу после «Звонка»', () => {
        const columns = reportEventColumnsOfList(FIELDS, DECISION_ON);
        expect(columns.slice(2, 6)).toMatchObject([
            { innerCode: 'call_plan', name: 'План Звонок' },
            { innerCode: 'call_done', name: 'Звонок' },
            {
                innerCode: 'call_in_progress_plan',
                name: 'План Звонок по решению',
            },
            { innerCode: 'call_in_progress_done', name: 'Звонок по решению' },
        ]);
        // Остальные колонки — те же и в том же порядке.
        expect(
            columns
                .map(column => column.innerCode)
                .filter(code => !code.startsWith('call_in_progress_')),
        ).toEqual(codesOf(FIELDS));
    });

    it('включено, но типа «Звонок по решению» на портале нет — колонок нет', () => {
        const [, typeField, ...rest] = FIELDS;
        const withoutDecision = [
            ACTION_FIELD,
            {
                ...typeField,
                items: typeField.items.filter(
                    item => item.code !== 'call_in_progress',
                ),
            },
            ...rest,
        ];
        expect(codesOf(withoutDecision, DECISION_ON)).toEqual(
            codesOf(withoutDecision),
        );
    });

    it('запрашиваются отдельные колонки, но не член группы «Звонок» с тем же кодом', () => {
        expect(
            isQueriedReportAction({
                innerCode: 'call_in_progress_plan',
                code: 'call_in_progress_plan',
            }),
        ).toBe(true);
        expect(
            isQueriedReportAction({
                innerCode: 'call_plan',
                code: 'call_in_progress_plan',
            }),
        ).toBe(false);
    });
});

type AddCmd = [string, string, Record<string, unknown>];

/** Расчёт отчёта на FIELDS: счётчик команды задаёт `totalOf(cmdKey)`. */
async function runReport(
    options: ReportViewOptions | undefined,
    totalOf: (cmdKey: string) => number,
) {
    const api = {
        addCmdBatch: jest.fn<void, AddCmd>(),
        callBatchWithConcurrency: jest.fn(() => {
            const keys = api.addCmdBatch.mock.calls.map(call => call[0]);
            const chunk = {
                result: Object.fromEntries(keys.map(key => [key, []])),
                result_total: Object.fromEntries(
                    keys.map(key => [key, totalOf(key)]),
                ),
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
                            ? { bitrixId: '55', bitrixfields: FIELDS }
                            : undefined,
                },
            }),
        ),
    };
    const useCase = new ReportKpiUseCase();
    await useCase.init('example.bitrix24.ru', pbx as never, undefined, options);
    const report = await useCase.generateKpiReport({
        dateFrom: '2026-06-01',
        dateTo: '2026-06-30',
        departament: [{ ID: '1', NAME: 'Иван', LAST_NAME: 'Иванов' }],
    } as ReportGetFiltersDto);
    const counts = Object.fromEntries(
        report[0].kpi.map(kpi => [kpi.id, kpi.count]),
    );
    return { commands: api.addCmdBatch.mock.calls, counts };
}

const filterOf = (commands: AddCmd[], cmdKey: string) =>
    commands.find(call => call[0] === cmdKey)?.[2].filter as Record<
        string,
        unknown
    >;

/** Счётчики: «Звонок» (вся группа) 10 / 8, отдельно по решению 3 / 2. */
const TOTALS: Record<string, number> = {
    user_1_action_call_plan: 10,
    user_1_action_call_done: 8,
    user_1_action_call_in_progress_plan: 3,
    user_1_action_call_in_progress_done: 2,
    user_1_action_ev_supply_done: 4,
};
const totalOf = (key: string): number => TOTALS[key] ?? 0;

describe('звонки по решению отдельно и «Поставка»: расчёт', () => {
    it('выключено — команд по решению нет; «Поставка» — своей командой по типу и действию', async () => {
        const { commands, counts } = await runReport(undefined, totalOf);

        const keys = commands.map(call => call[0]);
        expect(keys).not.toContain('user_1_action_call_in_progress_plan');
        expect(keys).not.toContain('user_1_action_call_in_progress_done');
        expect(filterOf(commands, 'user_1_action_ev_supply_done')).toEqual(
            expect.objectContaining({
                PROPERTY_100: 12,
                PROPERTY_101: SUPPLY_ID,
            }),
        );
        expect(counts.ev_supply_done).toBe(4);
        // Звонок по решению входит в IN-список группы «Звонок».
        expect(
            filterOf(commands, 'user_1_action_call_plan').PROPERTY_101,
        ).toEqual([22, CALL_IN_PROGRESS_ID]);
    });

    it('включено — по команде на колонку, только свой тип; сводные не меняются', async () => {
        const off = await runReport(undefined, totalOf);
        const on = await runReport(DECISION_ON, totalOf);

        expect(on.commands).toHaveLength(off.commands.length + 2);
        expect(
            filterOf(on.commands, 'user_1_action_call_in_progress_plan'),
        ).toEqual(
            expect.objectContaining({
                PROPERTY_100: 11,
                PROPERTY_101: CALL_IN_PROGRESS_ID,
            }),
        );
        expect(
            filterOf(on.commands, 'user_1_action_call_in_progress_done'),
        ).toEqual(
            expect.objectContaining({
                PROPERTY_100: 12,
                PROPERTY_101: CALL_IN_PROGRESS_ID,
            }),
        );
        // Группа «Звонок» по-прежнему с типом «по решению».
        expect(
            filterOf(on.commands, 'user_1_action_call_plan').PROPERTY_101,
        ).toEqual([22, CALL_IN_PROGRESS_ID]);

        expect(on.counts.call_in_progress_plan).toBe(3);
        expect(on.counts.call_in_progress_done).toBe(2);
        for (const code of [
            'result_communication_plan',
            'result_communication_done',
            'call_plan',
            'call_done',
        ]) {
            expect(on.counts[code]).toBe(off.counts[code]);
        }
        expect(on.counts.result_communication_plan).toBe(10);
        expect(on.counts.call_done).toBe(8);
    });
});
