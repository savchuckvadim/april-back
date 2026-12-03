import { TransferWorkUseCase } from '../use-cases/transfer-work.use-case';

export type Row = Record<string, unknown>;

export const portal = {
    getEntityFieldByCode: () => undefined,
    getFieldBitrixId: (field: { bitrixId: string }) => field.bitrixId,
    getSalesTaskGroupId: () => null,
    getTimezone: () => 'Europe/Moscow',
    getDealCategoryByCode: (code: string) =>
        code === 'sales_base' ? { bitrixId: '3', stages: [] } : undefined,
};

export interface TransferWorkHarnessOptions {
    portal?: typeof portal;
    /** Открытые задачи основной сделки 1024. */
    tasks?: Row[];
}

/**
 * Битрикс-заглушка передачи работы: чтение (scope и контакты) отвечает
 * одним batch-ответом, запись копится в журнал. Порядок событий — чтобы
 * проверить, что чтение идёт до первой записи.
 */
export function makeCtx(
    contacts: Row[],
    options: TransferWorkHarnessOptions = {},
) {
    const events: string[] = [];
    const contactUpdates: { id: number; fields: Row }[] = [];
    const dealUpdates: { id: number; fields: Row }[] = [];
    const companyUpdates: { id: number; fields: Row }[] = [];
    const taskUpdates: { id: number; fields: Row }[] = [];
    const buffer = {
        queue: (enqueue: () => void) => enqueue(),
        endGroup: jest.fn().mockResolvedValue(undefined),
        flush: jest.fn(() => {
            events.push('flush');
            return Promise.resolve();
        }),
    };
    const bitrix = {
        batch: {
            deal: {
                get: jest.fn(),
                getList: jest.fn(),
                contactItemsGet: jest.fn(),
                update: (_cmd: string, id: number, fields: Row) => {
                    events.push('deal.update');
                    dealUpdates.push({ id, fields });
                },
            },
            company: {
                contactItemsGet: jest.fn(),
                update: (_cmd: string, id: number, fields: Row) => {
                    events.push('company.update');
                    companyUpdates.push({ id, fields });
                },
            },
            contact: {
                update: (_cmd: string, id: number, fields: Row) => {
                    events.push('contact.update');
                    contactUpdates.push({ id, fields });
                },
            },
            task: {
                getList: jest.fn(),
                update: (_cmd: string, id: number, fields: Row) => {
                    events.push('task.update');
                    taskUpdates.push({ id, fields });
                },
                add: jest.fn(),
            },
        },
        api: {
            callBatchWithConcurrency: jest.fn(() => {
                events.push('read');
                return Promise.resolve([
                    {
                        result: {
                            scope_deal_1024: {
                                ID: '1024',
                                CATEGORY_ID: '3',
                                ASSIGNED_BY_ID: '5',
                                CLOSED: 'N',
                            },
                            scope_tasks_D_1024: { tasks: options.tasks ?? [] },
                            crm_rel_ct_deal_1024: contacts,
                            crm_rel_ct_company_7: [{ CONTACT_ID: '302' }],
                        },
                    },
                ]);
            }),
        },
    };
    /** Резолвер имён: отмечаем момент вызова в общем журнале. */
    const userNames = {
        resolve: jest.fn(() => {
            events.push('names');
            return Promise.resolve({});
        }),
    };
    return {
        ctx: {
            bitrix,
            portal: options.portal ?? portal,
            buffer,
            domain: 'd.b24.ru',
        },
        events,
        contactUpdates,
        dealUpdates,
        companyUpdates,
        taskUpdates,
        useCase: new TransferWorkUseCase(userNames as never),
    };
}

export const ITEM = {
    action: 'give' as const,
    companyId: 7,
    dealIds: [1024],
    newResponsibleId: 8,
    includeOverdue: true,
    rescheduleOverdue: false,
    moveMainDealToCold: false,
    createCallTask: false,
};
