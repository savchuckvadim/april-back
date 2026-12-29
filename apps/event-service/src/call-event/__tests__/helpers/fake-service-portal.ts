import { BitrixService } from '@/modules/bitrix';
import {
    COMPANY_ID,
    DEAL_ID,
    RECEIVED_AT,
    TASK_ID,
} from './call-event.fixture';
import { portalModel, ufName } from './service-portal.fixture';

type Fields = Record<string, unknown>;

/** Команда пачки: метод библиотеки (`task.add`) и его аргументы. */
export interface SentCommand {
    cmd: string;
    method: string;
    args: unknown[];
}

export interface FakeTask {
    id: number;
    title: string;
    deadline: string | null;
    status: number;
    crm: string[];
}

/** Отказ Битрикса выполнить команду. */
class Refusal extends Error {
    constructor(
        readonly code: string,
        message: string,
    ) {
        super(message);
    }
}

const TASK_DONE = 5;
const TASK_OPEN = 2;

/**
 * Битрикс разбирает команду пачки как строку адреса: `&` её разрезает, `+`
 * становится пробелом, `%XX` — символом.
 */
const received = (value: unknown): unknown => {
    if (typeof value === 'string') {
        if (value.includes('&')) throw new Error(`«&» разрежет: ${value}`);
        return decodeURIComponent(value.replace(/\+/g, ' '));
    }
    if (Array.isArray(value)) return value.map(received);
    if (typeof value === 'object' && value !== null) {
        return Object.fromEntries(
            Object.entries(value).map(([key, item]) => [key, received(item)]),
        );
    }
    return value;
};

/** `batch.<сущность>.<метод>(ключ, …)` → команда в очереди инстанса. */
const batchRecorder = (push: (command: SentCommand) => void): object =>
    new Proxy(
        {},
        {
            get: (_, entity: string) =>
                new Proxy(
                    {},
                    {
                        get:
                            (__, action: string) =>
                            (cmd: string, ...args: unknown[]) =>
                                push({
                                    cmd,
                                    method: `${entity}.${action}`,
                                    args,
                                }),
                    },
                ),
        },
    );

/** Значение свойства строки списка, как его отдаёт Битрикс: `{ id: … }`. */
const toRow = (row: Fields): Fields =>
    Object.fromEntries(
        Object.entries(row).map(([key, value]) => [
            key,
            key.startsWith('PROPERTY_')
                ? Object.fromEntries(
                      [value]
                          .flat()
                          .map((item, n) => [`${n + 1}`, String(item)]),
                  )
                : value,
        ]),
    );

/** Дату Битрикс принимает как `28.12.2026 15:04`, а отдаёт по ISO с поясом. */
const toStored = (value: unknown): unknown => {
    const date = /^(\d{2})\.(\d{2})\.(\d{4}) (\d{2}:\d{2})$/.exec(
        typeof value === 'string' ? value : '',
    );
    if (!date) return value;
    const [, day, month, year, time] = date;
    return `${year}-${month}-${day}T${time}:00+03:00`;
};

/** Портал отдела сервиса в памяти: то, что записали, потом и читается. */
export class FakeServicePortal {
    readonly model = portalModel();
    readonly company: Fields = {
        ID: `${COMPANY_ID}`,
        TITLE: 'Ромашка',
        ASSIGNED_BY_ID: '6',
    };
    readonly deals: Fields[] = [{ ID: `${DEAL_ID}` }];
    readonly contacts: Fields[] = [];
    /** Варианты полей-списков контакта по имени поля. */
    readonly contactOptions = new Map<
        string,
        { ID: string; VALUE: string }[]
    >();
    readonly tasks: FakeTask[] = [
        {
            id: TASK_ID,
            title: 'Обучение: Новый поиск',
            deadline: '2026-12-28T12:00:00+03:00',
            status: TASK_OPEN,
            crm: [`CO_${COMPANY_ID}`],
        },
    ];
    readonly taskComments: Fields[] = [];
    readonly newTasks: Fields[] = [];
    readonly timeline: Fields[] = [];
    readonly rows: Fields[] = [];
    readonly cards: Fields[] = [];
    products: string[] = [];
    /** Отказы по ключу команды. */
    readonly errors = new Map<string, string>();
    readonly sent: SentCommand[][] = [];
    private readonly queue: SentCommand[] = [];
    private lost: string | null = null;
    private dropped: string | null = null;

    readonly bitrix = {
        batch: batchRecorder(command => this.queue.push(command)),
        api: { callBatchWithConcurrency: () => this.send() },
        listItem: {
            all: ({ filter }: { filter: Fields }) =>
                Promise.resolve(
                    this.rows
                        .filter(row =>
                            Object.entries(filter).every(([key, value]) =>
                                [row[key.replace(/^=/, '')]]
                                    .flat()
                                    .includes(value),
                            ),
                        )
                        .map(toRow),
                ),
        },
        item: {
            listAll: (_: string, filter: Record<string, string>) =>
                Promise.resolve(
                    this.cards.filter(({ createdTime }) => {
                        const created = Date.parse(String(createdTime));
                        return (
                            created >= Date.parse(filter['>=createdTime']) &&
                            created < Date.parse(filter['<createdTime'])
                        );
                    }),
                ),
        },
    } as unknown as BitrixService;

    /** Пачка с этим методом выполнится, но ответ на неё не придёт. */
    loseAnswer(method: string): void {
        this.lost = method;
    }

    /** Пачка с этим методом не дойдёт: ничего не выполнится. */
    dropBatch(method: string): void {
        this.dropped = method;
    }

    /** Методы отправленных пачек по порядку. */
    get sentMethods(): string[][] {
        return this.sent.map(batch => batch.map(({ method }) => method));
    }

    private readonly methods: Record<string, (args: unknown[]) => unknown> = {
        'task.commentAdd': ([taskId, fields]) =>
            this.taskComments.push({ taskId, ...(fields as Fields) }),
        'task.update': ([id, fields]) => {
            this.task(id).deadline = this.deadline(fields as Fields);
            return true;
        },
        'task.complete': ([id]) => {
            this.task(id).status = TASK_DONE;
            return true;
        },
        'task.add': ([fields]) => this.addTask(fields as Fields),
        'task.getList': ([filter]) => ({
            tasks: this.tasks.filter(
                ({ crm, status }) =>
                    status <= Number((filter as Fields)['<=STATUS']) &&
                    crm.includes(
                        ((filter as Fields).UF_CRM_TASK as string[])[0],
                    ),
            ),
        }),
        'timeline.addTimelineComment': ([fields]) =>
            this.timeline.push(fields as Fields),
        'listItem.add': ([dto]) => {
            const { ELEMENT_CODE, FIELDS } = dto as Record<string, Fields>;
            if (this.rowsByCode(ELEMENT_CODE).length) {
                throw new Refusal(
                    'ERROR_ELEMENT_ALREADY_EXISTS',
                    'Element already exists',
                );
            }
            return this.rows.push({ CODE: ELEMENT_CODE, ...FIELDS });
        },
        'listItem.get': ([dto]) =>
            this.rowsByCode((dto as Fields).ELEMENT_CODE),
        'company.get': () =>
            Object.fromEntries(
                Object.entries(this.company).map(([key, value]) => [
                    key,
                    toStored(value),
                ]),
            ),
        'company.update': ([, fields]) =>
            Boolean(Object.assign(this.company, fields)),
        'company.contactItemsGet': () =>
            this.contacts.map(({ ID }) => ({ CONTACT_ID: Number(ID) })),
        'deal.getList': () =>
            [...this.deals].sort((a, b) => Number(b.ID) - Number(a.ID)),
        'deal.update': ([id, fields]) =>
            Boolean(
                Object.assign(
                    this.deals.find(({ ID }) => Number(ID) === id) ?? {},
                    fields,
                ),
            ),
        'contact.get': ([id]) =>
            this.contacts.find(({ ID }) => Number(ID) === id),
        'contact.getFieldList': ([filter]) => {
            const { FIELD_NAME } = filter as Record<string, string>;
            const LIST = this.contactOptions.get(FIELD_NAME);
            return LIST ? [{ LIST }] : [];
        },
        'productRow.list': () => ({
            productRows: this.products.map(productName => ({ productName })),
        }),
        'item.add': ([, fields]) =>
            this.cards.push({
                id: 900 + this.cards.length,
                createdTime: RECEIVED_AT.toISOString(),
                ...(fields as Fields),
            }),
        'item.update': ([id, , fields]) =>
            Boolean(
                Object.assign(
                    this.cards.find(card => card.id === id) ?? {},
                    fields,
                ),
            ),
    };

    private send(): Promise<unknown[]> {
        const commands = this.queue.splice(0);
        const isAbout = (method: string | null): boolean =>
            commands.some(command => command.method === method);
        if (isAbout(this.dropped)) {
            this.dropped = null;
            return Promise.reject(new Error('Батч-чанк не выполнен'));
        }
        this.sent.push(commands);
        const result: Fields = {};
        const errors: Fields = {};
        for (const { cmd, method, args } of commands) {
            try {
                const code = this.errors.get(cmd);
                if (code) throw new Refusal(code, 'отказ');
                result[cmd] = this.methods[method](args.map(received));
            } catch (error) {
                if (!(error instanceof Refusal)) throw error;
                errors[cmd] = {
                    error: error.code,
                    error_description: error.message,
                };
            }
        }
        if (isAbout(this.lost)) {
            this.lost = null;
            return Promise.reject(new Error('ответ не получен'));
        }
        const hasErrors = Object.keys(errors).length > 0;
        return Promise.resolve([
            { result, result_error: hasErrors ? errors : [] },
        ]);
    }

    private addTask(fields: Fields): object {
        const id = 100 + this.newTasks.push(fields);
        this.tasks.push({
            id,
            title: String(fields.TITLE),
            deadline: this.deadline(fields),
            status: TASK_OPEN,
            crm: fields.UF_CRM_TASK as string[],
        });
        return { task: { id } };
    }

    /** Срок приходит временем сервера (Москва), отдаётся с поясом. */
    private deadline({ DEADLINE }: Fields): string {
        return `${String(DEADLINE).replace(' ', 'T')}+03:00`;
    }

    private task(id: unknown): FakeTask {
        const task = this.tasks.find(item => item.id === id);
        if (!task) throw new Refusal('TASK_NOT_FOUND', 'Задача не найдена');
        return task;
    }

    private rowsByCode(code: unknown): Fields[] {
        return this.rows.filter(({ CODE }) => CODE === code);
    }
}

/** Значение поля компании или сделки по коду. */
export const uf = (entity: Fields, code: string): unknown =>
    entity[ufName(code)];
