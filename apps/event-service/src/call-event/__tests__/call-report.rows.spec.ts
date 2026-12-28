import {
    EnumOrkEventAction,
    EnumOrkEventCommunication,
    EnumOrkEventInitiative,
    EnumOrkResultStatus,
} from '@lib/portal-lib/pbx/pbx-ork-history-bx-list';
import { buildReportRows } from '../lib/call-report.rows';
import { CallingResultStatus } from '../types/calling-event.enum';
import {
    callingEventDto,
    currentTask,
    MANAGER_ID,
} from './helpers/call-event.fixture';
import { eventContext } from './helpers/service-portal.fixture';

const rowsOf = (...args: Parameters<typeof callingEventDto>) =>
    buildReportRows(eventContext(callingEventDto(...args)));

const noresult = { resultStatus: CallingResultStatus.noresult };

describe('строки «ОРК История» по отчёту', () => {
    it('результативный звонок: «Состоялся» по задаче и «Запланирован» по плану', () => {
        const rows = rowsOf({ report: { contact: { ID: 15 } } });
        expect(rows.map(({ params }) => params.name)).toEqual([
            'Обучение Состоялся',
            'Презентация\n Запланирован',
        ]);
        expect(rows.map(({ done }) => done)).toEqual([
            '✅ Обучение Состоялся',
            '📝 Презентация Запланирован',
        ]);
    });

    it('«Состоялся»: результат, связи со сделкой и контактом, ответственный задачи', () => {
        const [{ params }] = rowsOf({ report: { contact: { ID: 15 } } });
        expect(params).toMatchObject({
            eventTypeCode: 'et_ork_edu',
            eventActionCode: EnumOrkEventAction.ea_ork_done,
            resultStatusCode: EnumOrkResultStatus.ork_call_result_yes,
            communicationCode: EnumOrkEventCommunication.ec_ork_call,
            initiativeCode: EnumOrkEventInitiative.ei_ork_outgoing,
            responsibleId: 6,
            crmLinks: ['CO_10', 'D_20', 'C_15'],
            companyLink: ['CO_10'],
            contactId: 15,
            comment: 'Показали новый поиск',
        });
        // Автор не задан — его ставит сборщик: тот же, что ответственный.
        expect(params.authorId).toBeUndefined();
    });

    it('«Запланирован»: ответственный из плана, автор — постановщик', () => {
        const [, { params }] = rowsOf({ plan: { contact: { ID: 16 } } });
        expect(params).toMatchObject({
            eventTypeCode: 'et_ork_presentation',
            eventActionCode: EnumOrkEventAction.ea_ork_plan,
            communicationCode: EnumOrkEventCommunication.ec_ork_face,
            initiativeCode: EnumOrkEventInitiative.ei_ork_incoming,
            responsibleId: 8,
            authorId: 7,
            crmLinks: ['CO_10', 'D_20', 'C_16'],
            contactId: 16,
            planDate: '30.12.2026 11:00:00',
        });
    });

    it('нерезультативный с новым сроком: «Перенос» со сделкой, без второй строки', () => {
        const rows = rowsOf({ report: noresult });
        expect(rows).toHaveLength(1);
        expect(rows[0].done).toBe('↪️ Обучение Перенос');
        expect(rows[0].params).toMatchObject({
            name: 'Обучение\nПеренос',
            eventActionCode: EnumOrkEventAction.ea_ork_pound,
            crmLinks: ['CO_10', 'D_20'],
            planDate: '30.12.2026 11:00:00',
        });
        expect(rows[0].params.resultStatusCode).toBeUndefined();
    });

    it('нерезультативный без плана: «Не состоялся», даты плана нет', () => {
        const rows = rowsOf({ report: noresult, plan: { isActive: false } });
        expect(rows).toHaveLength(1);
        expect(rows[0].params).toMatchObject({
            name: 'Обучение\nНе состоялся',
            eventActionCode: EnumOrkEventAction.ea_ork_act_noresult_fail,
            planDate: '',
        });
        expect(rows[0].params.resultStatusCode).toBeUndefined();
    });

    it('план дальше четырёх месяцев: «Запланирован» есть и с задачей, и без неё', () => {
        const plan = { deadline: '15.06.2027 11:00:00', isExpired: true };
        const subjectsOf = (currentTask?: null) =>
            rowsOf({ plan, currentTask }).map(({ subject }) => subject);

        expect(subjectsOf()).toEqual([
            'Обучение Состоялся',
            'Презентация Запланирован',
        ]);
        expect(subjectsOf(null)).toEqual(['Презентация Запланирован']);
    });

    it('спонтанное событие: пара строк, автор — сотрудник, а не постановщик плана', () => {
        const rows = rowsOf({
            currentTask: null,
            plan: { isActive: false },
            report: {
                contact: { ID: 15 },
                communication: {
                    type: { code: 'mail', name: 'Письмо' },
                    initiative: { code: 'incoming', name: 'Входящая' },
                },
                spontaneous: [{ code: 'info', name: 'Инфоповод' }],
            },
        });
        expect(rows.map(({ params }) => params.name)).toEqual([
            'Инфоповод\n Запланирован',
            'Инфоповод\n Состоялся',
        ]);
        expect(rows.map(({ params }) => params.eventActionCode)).toEqual([
            EnumOrkEventAction.ea_ork_plan,
            EnumOrkEventAction.ea_ork_done,
        ]);
        for (const { params } of rows) {
            expect(params).toMatchObject({
                eventTypeCode: 'et_ork_info',
                communicationCode: EnumOrkEventCommunication.ec_ork_mail,
                initiativeCode: EnumOrkEventInitiative.ei_ork_incoming,
                responsibleId: 8,
                authorId: MANAGER_ID,
                crmLinks: ['CO_10', 'D_20'],
                contactId: 15,
            });
        }
        // Одна строка сводки на пару.
        expect(rows.map(({ done }) => done)).toEqual([
            undefined,
            '⚡ спонтанно: Инфоповод (Запланирован + Состоялся)',
        ]);
    });

    it('спонтанное по флагу старой формы — всегда исходящий звонок', () => {
        const [{ params }] = rowsOf({
            currentTask: null,
            plan: { isActive: false },
            report: {
                communication: {
                    type: { code: 'mail', name: 'Письмо' },
                    initiative: { code: 'incoming', name: 'Входящая' },
                },
                results: {
                    edu: true,
                    edu_first: false,
                    presentation: false,
                    signal: false,
                },
            },
        });
        expect(params).toMatchObject({
            name: 'Обучение\n Запланирован',
            communicationCode: EnumOrkEventCommunication.ec_ork_call,
            initiativeCode: EnumOrkEventInitiative.ei_ork_outgoing,
        });
    });

    it('время строк — момент отчёта, каждая следующая на секунду позже', () => {
        const rows = rowsOf({
            report: { spontaneous: [{ code: 'info', name: 'Инфоповод' }] },
        });
        expect(rows.map(({ params }) => params.date)).toEqual([
            '28.12.2026 15:04:05',
            '28.12.2026 15:04:06',
            '28.12.2026 15:04:07',
            '28.12.2026 15:04:08',
        ]);
    });

    it('старые коды типов переводятся в коды истории', () => {
        const [task] = rowsOf({
            currentTask: currentTask({ eventType: 'pere_long' }),
        });
        expect(task.params.eventTypeCode).toBe('et_ork_complect_up_work');
    });
});
