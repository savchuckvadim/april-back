import { BitrixService } from '@/modules/bitrix';
import { orkHistoryList } from '../../../ork-history/__tests__/ork-history.fixture';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { SignalTaskRow } from '../../types/service-signal.type';

export type FakeTask = SignalTaskRow & { id: number; groupId: number };

export interface FakeRow {
    ID: number;
    CODE?: string;
    NAME: string;
    [property: string]: unknown;
}

export interface SentCommand {
    cmd: string;
    method: 'contacts' | 'deals' | 'task.update' | 'row.add';
    params: Record<string, unknown>;
}

interface BatchError {
    error: string;
    error_description: string;
}

/** Битрикс разбирает команду пачки как адрес и декодирует значения. */
const decoded = (value: unknown): unknown =>
    typeof value === 'string' ? decodeURIComponent(value) : value;

/** Портал в памяти: задачи, строки истории, контакты и сделки. */
export class FakeSignalsPortal {
    tasks: FakeTask[] = [];
    rows: FakeRow[] = [];
    contacts: { ID: number; COMPANY_ID: number; email: string }[] = [];
    deals: { ID: number; COMPANY_ID: number; CLOSED: 'Y' | 'N' }[] = [];
    /** Ошибки по ключу команды. */
    readonly errors = new Map<string, BatchError>();
    /** Отправленные пачки. */
    readonly sent: SentCommand[][] = [];
    private queue: SentCommand[] = [];

    readonly getAllTasks = jest.fn((filter: Record<string, unknown>) =>
        Promise.resolve({
            tasks: this.tasks.filter(task => {
                const created = Date.parse(task.createdDate ?? '');
                return (
                    task.groupId === filter.GROUP_ID &&
                    created >= Date.parse(String(filter['>=CREATED_DATE'])) &&
                    created <= Date.parse(String(filter['<=CREATED_DATE']))
                );
            }),
            total: 0,
        }),
    );
    readonly getAllRows = jest.fn<Promise<FakeRow[]>, [{ filter: object }]>(
        () => Promise.resolve(this.rows),
    );

    readonly bitrix = {
        task: { getAll: this.getAllTasks },
        listItem: { all: this.getAllRows },
        batch: {
            contact: {
                getList: (cmd: string, params: Record<string, unknown>) =>
                    this.push({ cmd, method: 'contacts', params }),
            },
            deal: {
                getList: (cmd: string, params: Record<string, unknown>) =>
                    this.push({ cmd, method: 'deals', params }),
            },
            task: {
                update: (
                    cmd: string,
                    taskId: number,
                    fields: Record<string, unknown>,
                ) =>
                    this.push({
                        cmd,
                        method: 'task.update',
                        params: { taskId, ...fields },
                    }),
            },
            listItem: {
                add: (
                    cmd: string,
                    dto: {
                        ELEMENT_CODE: string;
                        FIELDS: Record<string, unknown>;
                    },
                ) =>
                    this.push({
                        cmd,
                        method: 'row.add',
                        params: { CODE: dto.ELEMENT_CODE, ...dto.FIELDS },
                    }),
            },
        },
        api: {
            callBatchWithConcurrency: () => Promise.resolve([this.send()]),
        },
    } as unknown as BitrixService;

    readonly model = {
        getListByCode: () => orkHistoryList(),
        getDealCategoryByCode: () => ({ bitrixId: 7 }),
        getServiceSignalTaskGroupId: () => 9,
    } as unknown as PortalModel;

    /** Команды записи — в пробном режиме их быть не должно. */
    get writes(): SentCommand[] {
        return this.sent
            .flat()
            .filter(({ method }) =>
                ['task.update', 'row.add'].includes(method),
            );
    }

    private push(command: SentCommand): void {
        this.queue.push(command);
    }

    private send(): { result: object; result_error: object } {
        const commands = this.queue;
        this.queue = [];
        this.sent.push(commands);
        const result: Record<string, unknown> = {};
        const errors: Record<string, BatchError> = {};
        for (const command of commands) {
            const error = this.errors.get(command.cmd) ?? this.refuse(command);
            if (error) errors[command.cmd] = error;
            else result[command.cmd] = this.run(command);
        }
        return {
            result,
            result_error: Object.keys(errors).length ? errors : [],
        };
    }

    private refuse({ method, params }: SentCommand): BatchError | undefined {
        const exists =
            method === 'row.add' &&
            this.rows.some(row => row.CODE === params.CODE);
        return exists
            ? {
                  error: 'ERROR_ELEMENT_ALREADY_EXISTS',
                  error_description: 'Element already exists',
              }
            : undefined;
    }

    private run({ method, params }: SentCommand): unknown {
        if (method === 'contacts') {
            const email = decoded(params.EMAIL);
            return this.contacts.filter(contact => contact.email === email);
        }
        if (method === 'deals') {
            return this.deals
                .filter(deal => String(deal.COMPANY_ID) === params.COMPANY_ID)
                .sort((a, b) => b.ID - a.ID);
        }
        if (method === 'task.update') {
            const task = this.tasks.find(({ id }) => id === params.taskId);
            if (task) task.ufCrmTask = params.UF_CRM_TASK as string[];
            return true;
        }
        const row = Object.fromEntries(
            Object.entries(params).map(([key, value]) => [key, decoded(value)]),
        );
        this.rows.push({ ID: this.rows.length + 1, NAME: '', ...row });
        return this.rows.length;
    }
}
