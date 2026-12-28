import { IBXCompany, IBXDeal } from '@/modules/bitrix';
import { ETimeZone } from '@lib/shared/lib/date';
import { orkRow } from '../../ork-history/__tests__/ork-history.fixture';
import { toOpenTasks } from '../lib/open-tasks.util';
import { MonthCardBuilder } from '../services/month-report/month-card.builder';
import {
    ClientContact,
    MonthReportSource,
} from '../services/month-report/month-report.type';
import {
    CONCURENT_ID,
    eventContext,
    ufName,
} from './helpers/service-portal.fixture';

const contact = (
    id: number,
    overrides: Partial<ClientContact> = {},
): ClientContact => ({
    id,
    name: 'Анна',
    assignedById: 6,
    position: 'Бухгалтер',
    type: 'Клиенты',
    phones: '+70000000001, +70000000002',
    emails: 'anna@example.com',
    callsPerMonth: 1,
    needDegree: 66,
    ...overrides,
});

const doneCall = (contactId?: string) =>
    orkRow(
        {
            ork_event_action: 'ea_ork_done',
            ork_event_type: 'et_ork_info',
            event_communication: 'ec_ork_call',
        },
        {
            ork_event_date: '28.12.2026 15:04:05',
            ...(contactId && { ork_crm_contact: contactId }),
        },
    );

const build = (source: Partial<MonthReportSource> = {}) =>
    new MonthCardBuilder(
        eventContext(),
        {
            company: {
                TITLE: 'Ромашка',
                ASSIGNED_BY_ID: '6',
            } as unknown as IBXCompany,
            tasks: toOpenTasks(
                [
                    { title: 'Звонок', deadline: '2026-12-29T10:00:00+03:00' },
                    {
                        title: 'Первичное Обучение',
                        deadline: '2026-12-30T11:00:00+03:00',
                    },
                ],
                ETimeZone.EUROPE_MOSCOW,
            ),
        },
        {
            contacts: [],
            deal: null,
            productNames: [],
            history: [],
            cards: [],
            ...source,
        },
    ).build();

describe('карточки «Отчёт за месяц»', () => {
    it('у тёзок — две карточки, каждая со своими звонками', () => {
        const [first, second, company] = build({
            contacts: [contact(15), contact(16)],
            history: [doneCall('15'), doneCall('C_16'), doneCall('16')],
        });
        expect([first.title, second.title]).toEqual([
            'Контакт: Анна',
            'Контакт: Анна',
        ]);
        expect(first.contactId).toBe(15);
        expect(first.values.count_communication_fact).toBe(1);
        expect(second.contactId).toBe(16);
        expect(second.values.count_communication_fact).toBe(2);
        expect(company.values.count_communication_fact).toBe(3);
    });

    it('карточка контакта: тип по-русски, все телефоны, ответственный — сотрудник', () => {
        const [card] = build({ contacts: [contact(15)] });
        expect(card.assignedById).toBe(6);
        expect(card.values).toMatchObject({
            crm: ['CO_10'],
            crm_company: 10,
            crm_contact: 15,
            type_client: 'Клиенты',
            position: 'Бухгалтер',
            phone: '+70000000001, +70000000002',
            email: 'anna@example.com',
            responsible: 5,
            count_communication_plan: 1,
            degree_need: '66 %',
        });
    });

    it('бывший контакт своей карточки не получает, но в итогах компании есть', () => {
        const cards = build({
            contacts: [contact(15)],
            history: [doneCall('99'), doneCall()],
        });
        expect(cards.map(({ contactId }) => contactId)).toEqual([15, null]);
        expect(cards[0].values.count_communication_fact).toBe(0);
        expect(cards[1].values.count_communication_fact).toBe(2);
    });

    it('планы компании — среднее по контактам', () => {
        const cards = build({
            contacts: [
                contact(15, { callsPerMonth: 1 / 3, needDegree: 33 }),
                contact(16, { callsPerMonth: 1, needDegree: 66 }),
            ],
        });
        expect(cards[2]).toMatchObject({
            title: 'Компания: Ромашка',
            contactId: null,
            values: {
                crm: ['CO_10', 'C_15', 'C_16'],
                crm_contact: ['C_15', 'C_16'],
                count_communication_plan: 0.67,
                degree_need: '49.5 %',
            },
        });
        expect(build()[0].values).toMatchObject({
            count_communication_plan: 0,
            degree_need: '0 %',
        });
    });

    it('следующий звонок и обучение — из открытых задач', () => {
        expect(build()[0].values).toMatchObject({
            date_next_call: '29.12.2026 10:00',
            date_next_edu: '30.12.2026 11:00',
        });
    });

    it('договор, конкурент и комплект — из сделки, только в карточке компании', () => {
        const [person, company] = build({
            contacts: [contact(15)],
            productNames: ['Комплект «Бухгалтер»'],
            deal: {
                [ufName('contract_end')]: '2027-05-31T03:00:00+03:00',
                [ufName('call_last_date')]: '2026-12-01T10:00:00+03:00',
                [ufName('op_concurents')]: String(CONCURENT_ID),
            } as unknown as IBXDeal,
        });
        expect(company.values).toMatchObject({
            contract_end: '31.05.2027 03:00',
            concurent: 'Другая система',
            complect_name: ['Комплект «Бухгалтер»'],
            // Звонков в истории нет — остаётся дата из сделки.
            date_last_call: '01.12.2026 10:00',
        });
        expect(person.values.contract_end).toBeUndefined();
    });

    it('дата последнего звонка из истории важнее даты из сделки', () => {
        const [company] = build({
            history: [doneCall()],
            deal: {
                [ufName('call_last_date')]: '2026-12-01T10:00:00+03:00',
            } as unknown as IBXDeal,
        });
        expect(company.values.date_last_call).toBe('28.12.2026 15:04:05');
    });
});
