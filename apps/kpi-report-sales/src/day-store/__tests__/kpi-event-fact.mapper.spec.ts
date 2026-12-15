import { buildReportActions } from '../../report/lib/report-actions.util';
import {
    fieldItem,
    listField,
} from '../../report/__tests__/fixtures/kpi-list.fixture';
import {
    dayStoreSelectFields,
    DayStoreListConfigError,
    resolveDayStoreListFields,
} from '../lib/day-store-list-fields.util';
import {
    DAY_STORE_ROW_ISSUES,
    mapListElementToFact,
} from '../lib/kpi-event-fact.mapper';
import {
    DAY_STORE_LIST,
    DAY_STORE_LIST_FIELDS,
    dayStorePortalModel,
    listRow,
} from './day-store.fixture';

const fields = resolveDayStoreListFields(dayStorePortalModel());

describe('resolveDayStoreListFields', () => {
    it('берёт поля хранилища; коды пунктов — сырые, как в отчёте', () => {
        expect(fields.listId).toBe('55');
        expect(fields.eventType.filterKey).toBe('PROPERTY_101');
        expect(fields.tags?.filterKey).toBe('PROPERTY_105');
        expect(fields.clientType?.filterKey).toBe('PROPERTY_106');
        // Пункт с префиксом списка не обрезается.
        expect(fields.items.resultStatus.get('31')).toBe(
            'sales_kpi_op_call_result_yes',
        );
        expect(dayStoreSelectFields(fields)).toEqual([
            'ID',
            'PROPERTY_101',
            'PROPERTY_100',
            'PROPERTY_103',
            'PROPERTY_102',
            'PROPERTY_104',
            'PROPERTY_110',
            'PROPERTY_107',
            'PROPERTY_108',
            'PROPERTY_105',
            'PROPERTY_106',
        ]);
    });

    it('коды типа и действия совпадают с кодами пунктов в действиях отчёта', () => {
        const [action, type] = DAY_STORE_LIST_FIELDS;
        const reportCodes = buildReportActions(
            action.items,
            type.items,
        ).flatMap(filter => [
            String(filter.actionItem.code),
            String(filter.actionTypeItem.code),
        ]);
        const storeCodes = [
            ...fields.items.eventAction.values(),
            ...fields.items.eventType.values(),
        ];
        for (const code of reportCodes) expect(storeCodes).toContain(code);
    });

    it('повтор кода поля — берётся последнее поле, как в старом отчёте', () => {
        const resolved = resolveDayStoreListFields({
            getListByCode: () => ({
                ...DAY_STORE_LIST,
                bitrixfields: [
                    ...DAY_STORE_LIST_FIELDS,
                    listField('sales_kpi_event_type', 'PROPERTY_201', [
                        fieldItem('call', 'Звонок', 77),
                    ]),
                ],
            }),
        } as never);
        expect(resolved.eventType.filterKey).toBe('PROPERTY_201');
        expect([...resolved.items.eventType.entries()]).toEqual([
            ['77', 'call'],
        ]);
    });

    it('без списка или обязательного поля — ошибка конфигурации', () => {
        expect(() =>
            resolveDayStoreListFields({
                getListByCode: () => undefined,
            } as never),
        ).toThrow(DayStoreListConfigError);
        expect(() =>
            resolveDayStoreListFields({
                getListByCode: () => ({
                    group: 'sales',
                    type: 'kpi',
                    bitrixId: '55',
                    bitrixfields: [],
                }),
            } as never),
        ).toThrow(DayStoreListConfigError);
    });
});

describe('mapListElementToFact', () => {
    it('коды пунктов, местное время → день и час, признаки и тип клиента', () => {
        const { fact, issues } = mapListElementToFact(
            listRow({
                id: 501,
                type: 'presentation',
                action: 'done',
                user: 7,
                date: '14.12.2026 23:45:10',
                plan: '16.12.2026 10:00:00',
                tags: ['law_forum', 'taken_to_work'],
                clientType: 'state',
                resultYes: true,
            }),
            fields,
        );
        expect(issues).toEqual([]);
        expect(fact).toEqual(
            expect.objectContaining({
                elementId: 501,
                eventAt: '2026-12-14 23:45:10',
                eventDay: '2026-12-14',
                eventHour: 23,
                planAt: '2026-12-16 10:00:00',
                planDay: '2026-12-16',
                responsibleId: 7,
                eventType: 'presentation',
                eventAction: 'done',
                resultStatus: 'sales_kpi_op_call_result_yes',
                tags: ['law_forum', 'taken_to_work'],
                clientType: 'state',
            }),
        );
    });

    it('в строку идут только даты, коды и номера: название и NAME записи не читаются', () => {
        const row = listRow({
            id: 511,
            type: 'call',
            action: 'done',
            user: 7,
            date: '14.12.2026 10:00:00',
            title: 'Презентация ООО «Ромашка»',
        });
        const { fact } = mapListElementToFact(row, fields);
        expect(Object.keys(fact ?? {}).sort()).toEqual(
            [
                'elementId',
                'eventAt',
                'eventDay',
                'eventHour',
                'planAt',
                'planDay',
                'responsibleId',
                'eventType',
                'eventAction',
                'workStatus',
                'resultStatus',
                'noresultReason',
                'failReason',
                'clientType',
                'tags',
                'companyId',
                'dealId',
                'leadId',
                'contactId',
            ].sort(),
        );
        expect(JSON.stringify(fact)).not.toContain('Ромашка');
        expect(JSON.stringify(fact)).not.toContain('Запись');
        // Поле «Название» есть в списке, но в select не запрашивается.
        expect(dayStoreSelectFields(fields)).not.toContain('PROPERTY_109');
    });

    it('время с поясом не пересчитывается: день и час — как в записи', () => {
        const row = listRow({
            id: 502,
            type: 'call',
            action: 'done',
            user: 7,
            date: '',
        });
        row.PROPERTY_103 = { n0: '2026-12-14T00:30:00+07:00' };
        const { fact } = mapListElementToFact(row, fields);
        expect(fact?.eventDay).toBe('2026-12-14');
        expect(fact?.eventHour).toBe(0);
    });

    it('id пункта, которого нет в слепке, пишется как #<id>', () => {
        const row = listRow({ id: 503, user: 7, date: '14.12.2026 10:00:00' });
        row.PROPERTY_101 = { n0: '999' };
        row.PROPERTY_100 = { n0: '12' };
        row.PROPERTY_110 = { n0: '555' };
        const { fact, issues } = mapListElementToFact(row, fields);
        expect(fact?.eventType).toBe('#999');
        expect(fact?.eventAction).toBe('done');
        expect(fact?.resultStatus).toBe('#555');
        expect(issues).toEqual([]);
    });

    it('привязки CRM: сделка, компания, лид, контакт', () => {
        const { fact } = mapListElementToFact(
            listRow({
                id: 504,
                type: 'call',
                action: 'done',
                user: 8,
                date: '14.12.2026 10:00:00',
                crm: ['L_44', 'D_12', 'D_13', 'C_9', 'CO_77'],
            }),
            fields,
        );
        expect(fact).toEqual(
            expect.objectContaining({
                dealId: 12,
                companyId: 77,
                leadId: 44,
                contactId: 9,
            }),
        );
    });

    it('компания из своего поля важнее привязки CRM', () => {
        const { fact } = mapListElementToFact(
            listRow({
                id: 505,
                type: 'call',
                action: 'done',
                user: 8,
                date: '14.12.2026 10:00:00',
                crm: ['CO_77'],
                company: '91',
            }),
            fields,
        );
        expect(fact?.companyId).toBe(91);
        expect(fact?.dealId).toBeNull();
    });

    it('запись без типа и действия не теряется: коды пустые, беды учтены', () => {
        const { fact, issues } = mapListElementToFact(
            listRow({ id: 506, user: 7, date: '14.12.2026 09:00:00' }),
            fields,
        );
        expect(fact?.eventType).toBe('');
        expect(fact?.eventAction).toBe('');
        expect(issues).toEqual([
            DAY_STORE_ROW_ISSUES.noType,
            DAY_STORE_ROW_ISSUES.noAction,
        ]);
    });

    it('без даты события (и при дате создания) или с мусорной датой — не пишется', () => {
        const noDate = listRow({ id: 507, type: 'call', user: 7, date: '' });
        noDate.DATE_CREATE = '14.12.2026 10:00:00';
        delete noDate.PROPERTY_103;
        expect(mapListElementToFact(noDate, fields)).toEqual({
            fact: null,
            issues: [DAY_STORE_ROW_ISSUES.noDate],
        });
        const junk = listRow({
            id: 508,
            type: 'call',
            user: 7,
            date: '01.01.1970 00:00:00',
        });
        expect(mapListElementToFact(junk, fields).issues).toEqual([
            DAY_STORE_ROW_ISSUES.noDate,
        ]);
        const noId = { ...listRow({ id: 509, user: 7, date: '14.12.2026' }) };
        noId.ID = '';
        expect(mapListElementToFact(noId, fields).issues).toEqual([
            DAY_STORE_ROW_ISSUES.noId,
        ]);
    });

    it('код пункта обрезается до длины колонки (40)', () => {
        const row = listRow({
            id: 510,
            type: 'call',
            action: 'done',
            user: 7,
            date: '14.12.2026 10:00:00',
        });
        row.PROPERTY_110 = { n0: '9'.repeat(60) };
        const { fact } = mapListElementToFact(row, fields);
        expect(fact?.resultStatus).toHaveLength(40);
    });

    it.each([
        ['текст вместо кода', 'Госзаказчик, звонить после 15'],
        ['код длиннее колонки (20)', 'x'.repeat(30)],
    ])('тип клиента — %s: не пишется', (_case, clientType) => {
        const { fact } = mapListElementToFact(
            listRow({
                id: 512,
                user: 7,
                date: '14.12.2026 10:00:00',
                clientType,
            }),
            fields,
        );
        expect(fact?.clientType).toBeNull();
    });

    it('признаки — только коды: текст, набранный руками, отбрасывается', () => {
        const { fact } = mapListElementToFact(
            listRow({
                id: 513,
                user: 7,
                date: '14.12.2026 10:00:00',
                tags: [
                    'law_forum',
                    'Клиент просил перезвонить',
                    'taken_to_work',
                ],
            }),
            fields,
        );
        expect(fact?.tags).toEqual(['law_forum', 'taken_to_work']);
    });
});
