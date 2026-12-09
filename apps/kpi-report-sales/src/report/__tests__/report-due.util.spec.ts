import type { Filter } from '../../shared/dto/kpi.dto';
import type { ListElementRow } from '../../shared/lib/list-elements-batch.util';
import {
    countDueRows,
    dueTypeCodesById,
    fieldItemIds,
    listElementFieldOf,
    REPORT_DUE_INNER_CODES,
    reportDueColumns,
    type ReportDueFields,
} from '../lib/report-due.util';
import { fieldItem, listField } from './fixtures/kpi-list.fixture';

const FIELDS: ReportDueFields = {
    planDate: { filterKey: 'PROPERTY_104', valueKeys: ['PROPERTY_104'] },
    eventType: {
        filterKey: 'PROPERTY_101',
        valueKeys: ['PROPERTY_101', '101'],
    },
};

/**
 * Запись списка: значения свойств — объектами `{ valueId: value }`, как
 * отдаёт Битрикс. Действие (PROPERTY_100) и привязка к CRM (PROPERTY_105)
 * — для наглядности: счёт на них не смотрит, их отбирает фильтр запроса.
 */
function record(
    id: number,
    typeId: number,
    props: { actionId?: number; crm?: string } = {},
): ListElementRow {
    const row: ListElementRow = {
        ID: String(id),
        PROPERTY_101: { [`90${id}`]: String(typeId) },
    };
    if (props.actionId) row.PROPERTY_100 = { [`93${id}`]: props.actionId };
    if (props.crm) row.PROPERTY_105 = { [`94${id}`]: props.crm };
    return row;
}

/** Действие отчёта с нужным innerCode (остальное для колонок не важно). */
const action = (innerCode: Filter['innerCode']): Filter =>
    ({
        innerCode,
        code: innerCode,
        name: innerCode,
        order: 0,
    }) as unknown as Filter;

const PLAN = 11;
const POUND = 13;

describe('report-due.util: колонки портала', () => {
    const reported = [
        action('call_plan'),
        action('call_done'),
        action('site_plan'),
        action('presentation_plan'),
        action('presentation_uniq_plan'),
    ];

    it('без поля даты следующей коммуникации или типа — колонок нет', () => {
        expect(
            reportDueColumns(reported, { ...FIELDS, planDate: undefined }),
        ).toEqual([]);
        expect(
            reportDueColumns(reported, { ...FIELDS, eventType: undefined }),
        ).toEqual([]);
    });

    it('группа есть, если в отчёте есть её «План»; шаблон KPI — это действие; уникальные презентации не входят', () => {
        const columns = reportDueColumns(reported, FIELDS);

        expect(columns.map(column => column.innerCode)).toEqual([
            'call_due',
            'site_due',
            'presentation_due',
        ]);
        expect(columns[0].template).toBe(reported[0]);
        expect(columns[0].typeCodes).toEqual([
            'xo',
            'come_call',
            'call',
            'call_in_progress',
            'call_in_money',
        ]);
        expect(
            reportDueColumns([action('presentation_uniq_plan')], FIELDS),
        ).toEqual([]);
    });

    it('коды всех колонок «К исполнению»: сводная и группы', () => {
        expect(REPORT_DUE_INNER_CODES).toEqual([
            'result_communication_due',
            'call_due',
            'site_due',
            'presentation_due',
        ]);
    });

    it("item'ы: id действий по кодам и карта «id типа → код» только для типов групп", () => {
        const actions = [
            fieldItem('plan', 'План', PLAN),
            fieldItem('done', 'Факт', 12),
            fieldItem('pound', 'Перенос', POUND),
        ];
        expect(fieldItemIds(actions, ['plan', 'pound'])).toEqual(['11', '13']);
        expect(fieldItemIds(undefined, ['plan'])).toEqual([]);

        const types = [
            fieldItem('call', 'Звонок', 21),
            fieldItem('presentation', 'Презентация', 22),
            fieldItem('presentation_uniq', 'Уникальная', 25),
            fieldItem('ev_offer', 'КП', 26),
        ];
        const columns = reportDueColumns(reported, FIELDS);
        expect([...dueTypeCodesById(types, columns)]).toEqual([
            ['21', 'call'],
            ['22', 'presentation'],
        ]);
    });

    it('поле слепка → ключи фильтра и значения; без идентификаторов — undefined', () => {
        expect(
            listElementFieldOf(listField('sales_kpi_crm', 'PROPERTY_9')),
        ).toEqual({ filterKey: 'PROPERTY_9', valueKeys: ['PROPERTY_9'] });
        expect(
            listElementFieldOf({
                ...listField('sales_kpi_crm', 'PROPERTY_9'),
                bitrixId: '9',
            }),
        ).toEqual({ filterKey: 'PROPERTY_9', valueKeys: ['PROPERTY_9', '9'] });
        expect(listElementFieldOf(undefined)).toBeUndefined();
        expect(
            listElementFieldOf({
                ...listField('sales_kpi_crm', ''),
                bitrixId: '',
            }),
        ).toBeUndefined();
    });
});

describe('report-due.util: счётчики по записям сотрудника', () => {
    const columns = reportDueColumns(
        [action('call_plan'), action('site_plan'), action('presentation_plan')],
        FIELDS,
    );
    const typeCodes = new Map([
        ['21', 'call'],
        ['24', 'come_call'],
        ['23', 'site'],
        ['22', 'presentation'],
    ]);

    it('пять презентаций одного клиента на день — 5: считаются дела, по клиентам не схлопывается', () => {
        const counts = countDueRows(
            Array.from({ length: 5 }, (_, index) =>
                record(index + 1, 22, { actionId: PLAN, crm: 'D_5' }),
            ),
            columns,
            FIELDS,
            typeCodes,
        );

        expect(counts.get('presentation_due')).toBe(5);
        expect(counts.get('result_communication_due')).toBe(5);
    });

    it('план и перенос одного клиента — 2: перенос тоже дело на день', () => {
        const counts = countDueRows(
            [
                record(1, 21, { actionId: PLAN, crm: 'L_7' }),
                record(2, 21, { actionId: POUND, crm: 'L_7' }),
            ],
            columns,
            FIELDS,
            typeCodes,
        );

        expect(counts.get('call_due')).toBe(2);
        expect(counts.get('result_communication_due')).toBe(2);
    });

    it('типы раскладываются по своим группам; чужой и неизвестный тип не считаются; сводная — сумма групп', () => {
        const counts = countDueRows(
            [
                record(1, 21),
                record(2, 24),
                record(3, 23),
                record(4, 22),
                record(5, 22),
                record(6, 25),
                record(7, 99),
            ],
            columns,
            FIELDS,
            typeCodes,
        );

        expect(Object.fromEntries(counts)).toEqual({
            call_due: 2,
            site_due: 1,
            presentation_due: 2,
            result_communication_due: 5,
        });
    });

    it('значение типа читается и под сырым ключом поля', () => {
        const counts = countDueRows(
            [{ ID: '9', '101': { '1': '22' } }],
            reportDueColumns([action('presentation_plan')], FIELDS),
            FIELDS,
            typeCodes,
        );
        expect(counts.get('presentation_due')).toBe(1);
    });

    it('нет записей — нули по всем колонкам', () => {
        expect(
            Object.fromEntries(countDueRows([], columns, FIELDS, typeCodes)),
        ).toEqual({
            call_due: 0,
            site_due: 0,
            presentation_due: 0,
            result_communication_due: 0,
        });
    });
});
