import { KpiListRowPlanner } from '../services/kpi-list-row.planner';
import {
    kpiOperationElementCode,
    operationCodePart,
} from '../lib/kpi-operation-code';
import { KpiEventPayload } from '../type/kpi-event-payload.type';
import { makeSalesList, makeSalesListsPortal } from './kpi-list.fixture';

const OP = '0f2b7d0e-2a1e-4a63-9a0a-9f1f2a3b4c5d';

const payload = (over: Partial<KpiEventPayload> = {}): KpiEventPayload => ({
    name: 'Холодный звонок',
    values: { event_date: '04.12.2026 11:09:45', crm: { n0: 'CO_187019' } },
    items: { event_type: 'xo', event_action: 'done' },
    scenario: 'report',
    ...over,
});

describe('коды строк от операции', () => {
    it('kpi_<сущность>_<op8>_<сценарий> — первые 8 знаков id операции', () => {
        expect(operationCodePart(OP)).toBe('0f2b7d0e');
        expect(kpiOperationElementCode('kpi', 187019, OP, 'report')).toBe(
            'kpi_187019_0f2b7d0e_report',
        );
        expect(kpiOperationElementCode('history', 187019, OP, 'plan')).toBe(
            'history_187019_0f2b7d0e_plan',
        );
    });

    it('один и тот же отчёт — один и тот же код при каждой сборке', () => {
        expect(kpiOperationElementCode('kpi', 1, OP, 'plan')).toBe(
            kpiOperationElementCode('kpi', 1, OP, 'plan'),
        );
        expect(operationCodePart('OP-1:x_y')).toBe('op1xy');
    });
});

describe('KpiListRowPlanner', () => {
    it('обычная строка — в оба списка, код от операции, поля по слепку списка', () => {
        const planner = new KpiListRowPlanner(makeSalesListsPortal());

        const { rows, warnings } = planner.rows([payload()], 187019, OP);

        expect(warnings).toEqual([]);
        expect(rows.map(row => [row.listType, row.code])).toEqual([
            ['kpi', 'kpi_187019_0f2b7d0e_report'],
            ['history', 'history_187019_0f2b7d0e_report'],
        ]);
        expect(rows[0].fields).toMatchObject({
            NAME: 'Холодный звонок',
            PROPERTY_2: '04.12.2026 11:09:45',
            PROPERTY_3: 11,
            PROPERTY_4: 21,
            PROPERTY_5: { n0: 'CO_187019' },
        });
    });

    it('финал — свой код дедупа в обоих списках; уникальная — только в KPI', () => {
        const planner = new KpiListRowPlanner(makeSalesListsPortal());
        const final = payload({
            scenario: 'final',
            dedup: {
                key: 'final_fail_187019_131737_361',
                scope: 'both',
                mode: 'upsert',
            },
        });
        const unique = payload({
            scenario: 'unique',
            items: { event_type: 'presentation_uniq', event_action: 'plan' },
            dedup: {
                key: '187019_131737_plan',
                scope: 'kpi',
                mode: 'insert-once',
                requireEventTypeItem: true,
            },
        });

        const { rows } = planner.rows([final, unique], 187019, OP);

        expect(rows.map(row => [row.listType, row.code])).toEqual([
            ['kpi', 'final_fail_187019_131737_361'],
            ['history', 'final_fail_187019_131737_361'],
            ['kpi', '187019_131737_plan'],
        ]);
    });

    it('варианта типа события в списке нет — строка пропущена с предупреждением', () => {
        const planner = new KpiListRowPlanner(makeSalesListsPortal());
        const unique = payload({
            items: {
                event_type: 'presentation_contact_uniq',
                event_action: 'plan',
            },
            dedup: {
                key: '187019_131737_ 55_plan',
                scope: 'kpi',
                mode: 'insert-once',
                requireEventTypeItem: true,
            },
        });

        const { rows, warnings } = planner.rows([unique], 187019, OP);

        expect(rows).toEqual([]);
        expect(warnings).toEqual([
            expect.stringContaining('presentation_contact_uniq') as string,
        ]);
    });

    it('списков нет — ни одной строки и слово об этом', () => {
        const planner = new KpiListRowPlanner(makeSalesListsPortal([]));

        expect(planner.rows([payload()], 1, OP)).toEqual({
            rows: [],
            warnings: ['Списки «ОП KPI» и «ОП История» не настроены'],
        });
    });

    it('истории — свои item’ы поверх общих', () => {
        const planner = new KpiListRowPlanner(
            makeSalesListsPortal([makeSalesList('history')]),
        );

        const { rows } = planner.rows(
            [payload({ historyItems: { event_type: 'call' } })],
            1,
            OP,
        );

        expect(rows[0].fields).toMatchObject({ PROPERTY_3: 12 });
    });
});
