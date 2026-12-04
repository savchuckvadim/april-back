import { BitrixService } from '@/modules/bitrix';
import {
    EVENT_FLOW_SUBJECT_KIND,
    EnumEventFlowStatus,
    EventReportJournalEntry,
} from '@lib/event-report-flow';
import { EventReportContext } from '../../services/context/event-report.context';
import { KpiResendContext } from '../kpi-resend.context-loader';
import { makeSalesListsPortal } from '../../../shared/kpi-list-flow/__tests__/kpi-list.fixture';

/** Образец 04.12.2026: garantservisvoronezh, задача 828507, CO_187019, D_131737. */
export const OP = '0f2b7d0e-2a1e-4a63-9a0a-9f1f2a3b4c5d';
export const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
export const EVENT_AT = new Date('2026-12-04T08:09:45.000Z');

/** Отчёт по холодному звонку: состоялся, следующий шаг — звонок в 13:15. */
export const reportDto = {
    domain: DOMAIN,
    currentTask: { id: 828507, eventType: 'xo', name: 'Холодный звонок' },
    context: { companyId: 187019 },
    report: {
        resultStatus: 'result',
        workStatus: { current: { code: 'inJob' } },
        description: 'Главбух на месте',
        contact: null,
        isNoCall: false,
    },
    plan: {
        isActive: true,
        isPlanned: true,
        type: { current: { code: 'warm' } },
        name: 'Звонок',
        deadline: '04.12.2026 13:15:00',
        responsibility: { ID: 361 },
        createdBy: { ID: 481 },
        contact: null,
    },
    presentation: { isPresentationDone: false, isUnplannedPresentation: false },
};

export const makeEntry = (): EventReportJournalEntry => ({
    domain: DOMAIN,
    operationId: OP,
    receivedAt: '2026-12-04T08:09:44.000Z',
    dto: reportDto,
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
        comment: 'Главбух на месте',
        contact: null,
        plan: null,
        presentationDone: false,
        unplannedPresentation: false,
        department: null,
    },
    lockSubject: { kind: EVENT_FLOW_SUBJECT_KIND.task, key: 'task:828507' },
    outcome: {
        status: EnumEventFlowStatus.FAILED,
        at: '2026-12-04T08:09:47.000Z',
        startedAt: EVENT_AT.toISOString(),
    },
    lastFailure: null,
    retries: [],
});

/**
 * Битрикс-заглушка: чтение строки по ELEMENT_CODE, поиск соседей фильтром,
 * пачка `lists.element.add`. Задача, сделки и лента — шпионы, которых
 * «Дослать KPI» трогать не должен.
 */
export const makeBitrix = (
    existing: Record<string, number> = {},
    nearby: Record<string, unknown>[] = [],
) => {
    const adds: { cmd: string; dto: Record<string, unknown> }[] = [];
    const get = jest.fn(
        (dto: { ELEMENT_CODE?: string; filter?: Record<string, unknown> }) => {
            if (dto.ELEMENT_CODE) {
                const id = existing[dto.ELEMENT_CODE];
                return id
                    ? Promise.resolve({
                          result: [{ ID: String(id), CODE: dto.ELEMENT_CODE }],
                      })
                    : Promise.reject(new Error('Element not found'));
            }
            return Promise.resolve({ result: nearby });
        },
    );
    let nextId = 235171;
    const callBatchWithConcurrency = jest.fn(() =>
        Promise.resolve([
            {
                result: Object.fromEntries(
                    adds.map(add => [add.cmd, nextId++]),
                ),
                result_error: [],
            },
        ]),
    );
    const forbidden = {
        task: { add: jest.fn(), update: jest.fn(), complete: jest.fn() },
        deal: { add: jest.fn(), update: jest.fn() },
        timeline: { add: jest.fn() },
    };
    const bitrix = {
        listItem: { get },
        batch: {
            listItem: {
                add: (cmd: string, dto: Record<string, unknown>) =>
                    adds.push({ cmd, dto }),
            },
            ...forbidden,
        },
        api: { callBatchWithConcurrency },
    };
    return {
        bitrix: bitrix as unknown as BitrixService,
        get,
        adds,
        callBatchWithConcurrency,
        forbidden,
    };
};

/** Контекст, как его прочитал бы loader: компания, основная сделка 131737. */
export const makeLoaded = (
    bitrix: BitrixService,
    baseDealId: string | null = '131737',
): KpiResendContext => {
    const portal = makeSalesListsPortal();
    const ctx = new EventReportContext(
        reportDto as never,
        portal,
        {
            entityType: 'company',
            entityId: 187019,
            company: { ID: '187019' },
            lead: null,
            currentBaseDeal: baseDealId
                ? { ID: baseDealId, ASSIGNED_BY_ID: '361' }
                : null,
            currentPresDeal: null,
        } as never,
        EVENT_AT,
    );
    return {
        bitrix,
        portal,
        ctx,
        eventAt: EVENT_AT,
        deals: {
            baseDealId,
            newPlanPresDealId: null,
            newUnplannedPresDealId: null,
        },
    };
};
