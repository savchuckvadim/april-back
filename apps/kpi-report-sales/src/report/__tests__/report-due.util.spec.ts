import type { Filter } from '../../shared/dto/kpi.dto';
import type { ListElementRow } from '../../shared/lib/list-elements-batch.util';
import {
    countDueClients,
    dueClientKey,
    dueTypeCodesById,
    fieldItemIds,
    listElementFieldOf,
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
    crm: { filterKey: 'PROPERTY_105', valueKeys: ['PROPERTY_105'] },
    crmCompany: { filterKey: 'PROPERTY_106', valueKeys: ['PROPERTY_106'] },
    crmContact: { filterKey: 'PROPERTY_107', valueKeys: ['PROPERTY_107'] },
};

/** Запись списка: значения свойств — объектами `{ valueId: value }`, как отдаёт Битрикс. */
function record(
    id: number,
    typeId: number,
    props: { crm?: string[]; company?: string; contact?: string } = {},
): ListElementRow {
    const row: ListElementRow = {
        ID: String(id),
        PROPERTY_101: { [`90${id}`]: String(typeId) },
    };
    if (props.crm) {
        row.PROPERTY_105 = Object.fromEntries(
            props.crm.map((ref, index) => [String(1000 + index), ref]),
        );
    }
    if (props.company) row.PROPERTY_106 = { [`91${id}`]: props.company };
    if (props.contact) row.PROPERTY_107 = { [`92${id}`]: props.contact };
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

describe('report-due.util: ключ клиента', () => {
    it('сделка или лид из поля CRM — главный ключ; ссылки на компанию при них не считаются', () => {
        expect(dueClientKey(record(1, 21, { crm: ['D_5'] }), FIELDS)).toBe(
            'crm:D_5',
        );
        expect(
            dueClientKey(record(2, 21, { crm: ['CO_7', 'D_5'] }), FIELDS),
        ).toBe('crm:D_5');
        expect(dueClientKey(record(3, 21, { crm: ['L_7'] }), FIELDS)).toBe(
            'crm:L_7',
        );
    });

    it('без сделки и лида — связка компания/контакт из своих полей либо из ссылок CRM', () => {
        expect(dueClientKey(record(4, 23, { company: '9' }), FIELDS)).toBe(
            'client:9|',
        );
        expect(dueClientKey(record(5, 23, { crm: ['CO_9'] }), FIELDS)).toBe(
            'client:9|',
        );
        expect(dueClientKey(record(6, 23, { contact: 'C_12' }), FIELDS)).toBe(
            'client:|12',
        );
        expect(
            dueClientKey(
                record(7, 23, { company: '9', contact: '12' }),
                FIELDS,
            ),
        ).toBe('client:9|12');
    });

    it('без привязок к CRM — сама запись', () => {
        expect(dueClientKey(record(8, 22), FIELDS)).toBe('row:8');
    });

    it('значение типа читается и под сырым ключом поля', () => {
        const typeCodes = new Map([['22', 'presentation']]);
        const counts = countDueClients(
            [{ ID: '9', '101': { '1': '22' } }],
            reportDueColumns([action('presentation_plan')], FIELDS),
            FIELDS,
            typeCodes,
        );
        expect(counts.get('presentation_due')).toBe(1);
    });
});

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

    it("item'ы: id действий по кодам и карта «id типа → код» только для типов групп", () => {
        const actions = [
            fieldItem('plan', 'План', 11),
            fieldItem('done', 'Факт', 12),
            fieldItem('pound', 'Перенос', 13),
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

describe('report-due.util: счётчики по строкам сотрудника', () => {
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

    it('считаются клиенты, не записи; строки чужого и неизвестного типа не считаются; сводная — сумма групп', () => {
        const counts = countDueClients(
            [
                record(1, 21, { crm: ['D_5'] }),
                record(2, 21, { crm: ['D_5'] }),
                record(3, 24, { crm: ['L_7'] }),
                record(4, 23, { company: '9' }),
                record(5, 23, { crm: ['CO_9'] }),
                record(6, 22),
                record(7, 22, { crm: ['D_5'] }),
                record(8, 25),
                record(9, 99),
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

    it('нет строк — нули по всем колонкам', () => {
        expect(
            Object.fromEntries(countDueClients([], columns, FIELDS, typeCodes)),
        ).toEqual({
            call_due: 0,
            site_due: 0,
            presentation_due: 0,
            result_communication_due: 0,
        });
    });
});
