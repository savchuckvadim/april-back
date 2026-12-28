import { CallingEventDto } from '../../dto/calling-event.dto';
import { CallEvent, CallEventProgress } from '../../types/call-event.type';
import {
    CallingEventType,
    CallingResultStatus,
} from '../../types/calling-event.enum';

export const DOMAIN = 'example.bitrix24.ru';
export const COMPANY_ID = 10;
export const DEAL_ID = 20;
export const TASK_ID = 30;
export const MANAGER_ID = 5;

/** 28.12.2026 15:04:05 по Москве. */
export const RECEIVED_AT = new Date('2026-12-28T12:04:05Z');

const kind = (code: string, name: string) => ({ code, name });

/** Отчёт по задаче обучения. */
export const currentTask = (
    overrides: Partial<NonNullable<CallingEventDto['currentTask']>> = {},
): NonNullable<CallingEventDto['currentTask']> => ({
    id: TASK_ID,
    ufCrmTask: [`CO_${COMPANY_ID}`],
    title: 'Обучение: Новый поиск',
    eventType: CallingEventType.edu,
    type: 'Обучение',
    name: 'Новый поиск',
    responsibleId: 6,
    ...overrides,
});

/** Состоявшийся звонок по задаче, следующим запланирована презентация. */
export const callingEventDto = (
    overrides: {
        report?: Partial<CallingEventDto['report']>;
        plan?: Partial<CallingEventDto['plan']>;
        bx?: Partial<CallingEventDto['bx']>;
        currentTask?: CallingEventDto['currentTask'] | null;
        companyInPlacement?: number;
    } = {},
): CallingEventDto =>
    ({
        domain: DOMAIN,
        report: {
            resultStatus: CallingResultStatus.result,
            description: 'Показали новый поиск',
            results: {
                edu: false,
                edu_first: false,
                presentation: false,
                signal: false,
            },
            communication: {
                type: kind('call', 'Звонок'),
                initiative: kind('outgoing', 'Исходящая'),
            },
            ...overrides.report,
        },
        plan: {
            deadline: '30.12.2026 11:00:00',
            name: 'Обзор комплекта',
            createdBy: { ID: 7 },
            responsibility: { ID: 8 },
            type: {
                current: kind(CallingEventType.presentation, 'Презентация'),
            },
            isActive: true,
            isExpired: false,
            communication: {
                type: kind('face', 'Выезд'),
                initiative: kind('incoming', 'Входящая'),
            },
            ...overrides.plan,
        },
        placement: {
            options: { ID: overrides.companyInPlacement ?? COMPANY_ID },
        },
        currentTask:
            overrides.currentTask === undefined
                ? currentTask()
                : overrides.currentTask,
        departament: { currentUser: { ID: MANAGER_ID } },
        bx: {
            companyId: COMPANY_ID,
            dealId: DEAL_ID,
            taskGroupId: 34,
            ...overrides.bx,
        },
    }) as CallingEventDto;

/** Событие очереди; ход обработки хранится в самом объекте, как в задании. */
export const callEvent = (
    dto: CallingEventDto = callingEventDto(),
    progress: CallEventProgress = { started: [], done: {} },
): CallEvent & { saved: CallEventProgress[] } => {
    const saved: CallEventProgress[] = [];
    return {
        dto,
        key: '1798459445000_77',
        receivedAt: RECEIVED_AT,
        progress,
        saved,
        save: next => {
            saved.push(next);
            return Promise.resolve();
        },
    };
};
