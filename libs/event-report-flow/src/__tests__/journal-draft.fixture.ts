import { EVENT_FLOW_SUBJECT_KIND } from '../subject-lock/event-flow-subject';
import type { EventReportJournalDraft } from '../journal/event-report-journal.types';

/** Случай 04.12.2026: garantservisvoronezh, задача 828507. */
export const JOURNAL_DOMAIN = 'garantservisvoronezh.bitrix24.ru';
export const JOURNAL_OPERATION_ID = '0f2b7d0e-2a1e-4a63-9a0a-9f1f2a3b4c5d';

/** Запись журнала при приёме — как её собирает event-sales. */
export const makeJournalDraft = (
    over: Partial<EventReportJournalDraft> = {},
): EventReportJournalDraft => ({
    domain: JOURNAL_DOMAIN,
    operationId: JOURNAL_OPERATION_ID,
    receivedAt: '2026-12-04T08:09:44.000Z',
    dto: {
        domain: JOURNAL_DOMAIN,
        currentTask: { id: 828507 },
        context: { companyId: 187019 },
    },
    sender: {
        employeeId: 361,
        authorId: 481,
        actingManager: null,
        impersonatedBy: null,
    },
    client: {
        companyId: 187019,
        dealId: null,
        leadId: null,
        taskId: 828507,
        taskTitle: 'Холодный звонок',
    },
    summary: {
        result: 'Результативный',
        workStatus: 'В работе',
        failType: null,
        failReason: null,
        comment: 'Договорились созвониться после обеда',
        contact: { id: 55120, name: 'Петрова Анна', phones: [] },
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
    },
    lockSubject: { kind: EVENT_FLOW_SUBJECT_KIND.task, key: 'task:828507' },
    ...over,
});
