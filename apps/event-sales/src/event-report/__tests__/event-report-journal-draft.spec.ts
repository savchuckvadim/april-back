import { EVENT_FLOW_SUBJECT_KIND } from '@lib/event-report-flow';
import { EventSalesFlowDto } from '../dto/event-sale-flow/event-sales-flow.dto';
import {
    EnumEventItemResultType,
    EnumWorkStatusCode,
} from '../types/report-types';
import { eventReportJournalDraft } from '../lib/event-report-journal-draft';

/**
 * Запись журнала при приёме отчёта (04.12.2026, garantservisvoronezh,
 * задача 828507): по журналу отчёт восстанавливали руками, а полезных
 * данных — комментарий, план, контакт — в нём почти не было.
 */
const dto = (over: Record<string, unknown> = {}): EventSalesFlowDto =>
    ({
        domain: 'garantservisvoronezh.bitrix24.ru',
        operationId: 'op-1',
        currentTask: { id: 828507, title: 'Холодный звонок ООО «Вега»' },
        context: { companyId: 187019, dealId: 131737 },
        report: {
            resultStatus: EnumEventItemResultType.RESULT,
            workStatus: {
                current: { code: EnumWorkStatusCode.inJob, name: 'В работе' },
            },
            noresultReason: { current: { name: 'Занято' } },
            failType: { current: { name: 'Гарант/Запрет' } },
            failReason: { current: { name: 'Не было времени' } },
            description: 'Главбух на месте, перезвонить после обеда',
            contact: {
                ID: 55120,
                NAME: 'Анна',
                LAST_NAME: 'Петрова',
                PHONE: [{ VALUE: '+79001234567' }],
            },
            isNoCall: false,
        },
        plan: {
            isActive: true,
            isPlanned: true,
            type: { current: { name: 'Звонок' } },
            name: 'Звонок',
            deadline: '04.12.2026 13:15:00',
            responsibility: { ID: 361 },
            createdBy: { ID: 481 },
            contact: null,
        },
        presentation: {
            isPresentationDone: false,
            isUnplannedPresentation: false,
        },
        placement: { placement: 'CRM_COMPANY_DETAIL_TAB', AUTH_ID: 'секрет' },
        ...over,
    }) as unknown as EventSalesFlowDto;

describe('eventReportJournalDraft', () => {
    it('что выбрал менеджер — словами: результат, статус, комментарий, контакт, план', () => {
        const draft = eventReportJournalDraft(
            dto(),
            'op-1',
            '2026-12-04T08:09:44Z',
        );

        expect(draft.summary).toEqual({
            result: 'Результативный',
            workStatus: 'В работе',
            failType: null,
            failReason: null,
            comment: 'Главбух на месте, перезвонить после обеда',
            contact: {
                id: 55120,
                name: 'Петрова Анна',
                phones: ['+79001234567'],
            },
            plan: {
                type: 'Звонок',
                name: 'Звонок',
                deadline: '04.12.2026 13:15:00',
                responsibleId: 361,
                contact: null,
            },
            presentationDone: false,
            unplannedPresentation: false,
            department: null,
        });
    });

    it('кто отправил и по кому: сотрудник, автор, клиент, дело', () => {
        const draft = eventReportJournalDraft(
            dto(),
            'op-1',
            '2026-12-04T08:09:44Z',
        );

        expect(draft).toMatchObject({
            domain: 'garantservisvoronezh.bitrix24.ru',
            operationId: 'op-1',
            receivedAt: '2026-12-04T08:09:44Z',
            sender: {
                employeeId: 361,
                authorId: 481,
                actingManager: null,
                impersonatedBy: null,
            },
            client: {
                companyId: 187019,
                dealId: 131737,
                leadId: null,
                taskId: 828507,
                taskTitle: 'Холодный звонок ООО «Вега»',
            },
            // «Повторить» из админки займёт дело тем же ключом.
            lockSubject: {
                kind: EVENT_FLOW_SUBJECT_KIND.task,
                key: 'task:828507',
            },
        });
    });

    it('тело отчёта — целиком, но без ключей доступа', () => {
        const draft = eventReportJournalDraft(
            dto(),
            'op-1',
            '2026-12-04T08:09:44Z',
        );

        expect(draft.dto).toMatchObject({
            currentTask: { id: 828507 },
            plan: { deadline: '04.12.2026 13:15:00' },
        });
        expect(draft.dto.placement).toEqual({
            placement: 'CRM_COMPANY_DETAIL_TAB',
        });
    });

    it('отказ: тип и причина; нерезультативный — с причиной; недозвон — словом', () => {
        const fail = eventReportJournalDraft(
            dto({
                report: {
                    resultStatus: EnumEventItemResultType.NORESULT,
                    workStatus: {
                        current: {
                            code: EnumWorkStatusCode.fail,
                            name: 'Отказ',
                        },
                    },
                    noresultReason: { current: { name: 'Занято' } },
                    failType: { current: { name: 'Гарант/Запрет' } },
                    failReason: { current: { name: 'Не было времени' } },
                    isNoCall: false,
                },
                plan: { isActive: false, isPlanned: false },
            }),
            'op-2',
            '2026-12-04T08:00:00Z',
        );
        expect(fail.summary).toMatchObject({
            result: 'Нерезультативный: Занято',
            workStatus: 'Отказ',
            failType: 'Гарант/Запрет',
            failReason: 'Не было времени',
            plan: null,
        });

        const noCall = eventReportJournalDraft(
            dto({ report: { isNoCall: true, resultStatus: null } }),
            'op-3',
            '2026-12-04T08:00:00Z',
        );
        expect(noCall.summary.result).toBe('Недозвон');
    });

    it('режим руководителя и «работать как» — в отправителе', () => {
        const draft = eventReportJournalDraft(
            dto({
                actingManager: { ID: 481, NAME: 'Иванов Иван' },
                impersonatedBy: { ID: 447 },
            }),
            'op-1',
            '2026-12-04T08:09:44Z',
        );

        expect(draft.sender.actingManager).toEqual({
            id: 481,
            name: 'Иванов Иван',
        });
        expect(draft.sender.impersonatedBy).toEqual({ id: 447, name: null });
    });
});
