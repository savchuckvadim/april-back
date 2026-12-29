type Row = Record<string, unknown>;

export interface TmcWorld {
    companies: Row[];
    deals: Row[];
    tasks: Array<{ id: string; ufCrmTask: string[] }>;
    /** Контакты компании 7. */
    contacts: number[];
}

export type Journal = Array<[string, ...unknown[]]>;

const text = (value: unknown): string =>
    typeof value === 'string' || typeof value === 'number' ? `${value}` : '';

const matches = (row: Row, filter: Row): boolean =>
    Object.entries(filter).every(([key, value]) => {
        const cell = text(row[key.replace(/^=/, '')]);
        const wanted = (Array.isArray(value) ? value : [value]).map(text);
        return wanted.some(item => cell === item || cell === `D_${item}`);
    });

/** Битрикс в памяти: команды копятся, пакет отвечает по их виду и фильтру. */
export const fakeBitrix = (world: TmcWorld, failOn?: string) => {
    const pending = new Map<string, () => unknown>();
    const journal: Journal = [];
    const command =
        (name: string, answer: (...args: unknown[]) => unknown = () => ({})) =>
        (key: string, ...args: unknown[]) => {
            journal.push([name, key, ...args]);
            pending.set(key, () => answer(...args));
        };
    const byId = (rows: Row[]) => (id: unknown) =>
        rows.find(row => row.ID === text(id)) ?? null;
    const none = () => [];
    const bitrix = {
        api: {
            domain: 'd.b24.ru',
            callBatchWithConcurrency: () => {
                const result: Row = {};
                for (const [key, answer] of pending) {
                    if (failOn && key.includes(failOn)) {
                        pending.clear();
                        return Promise.reject(new Error('портал не ответил'));
                    }
                    result[key] = answer();
                }
                pending.clear();
                return Promise.resolve([{ result }]);
            },
        },
        deal: {
            all: (filter: Row) =>
                Promise.resolve(world.deals.filter(d => matches(d, filter))),
        },
        item: { listAll: () => Promise.resolve([]) },
        lead: { getList: () => Promise.resolve({ result: [] }) },
        imNotify: { systemAdd: () => Promise.resolve(1) },
        batch: {
            company: {
                get: command('company.get', byId(world.companies)),
                update: command('company.update'),
                contactItemsGet: command('company.contacts', () =>
                    world.contacts.map(CONTACT_ID => ({ CONTACT_ID })),
                ),
            },
            deal: {
                get: command('deal.get', byId(world.deals)),
                getList: command('deal.getList', filter =>
                    world.deals.filter(d => matches(d, filter as Row)),
                ),
                update: command('deal.update'),
                set: command('deal.set', () => 999),
                contactItemsGet: command('deal.contacts', none),
            },
            lead: {
                getList: command('lead.getList', none),
                contactItemsGet: command('lead.contacts', none),
                update: command('lead.update'),
            },
            contact: { update: command('contact.update') },
            task: {
                getList: command('task.getList', filter => ({
                    tasks: world.tasks.filter(task =>
                        task.ufCrmTask.includes(
                            text(
                                (filter as { UF_CRM_TASK: string[] })
                                    .UF_CRM_TASK[0],
                            ),
                        ),
                    ),
                })),
                complete: command('task.complete'),
                add: command('task.add', () => ({ task: { id: 1 } })),
            },
            item: { update: command('item.update') },
            listItem: { add: command('listItem.add', () => 1) },
            timeline: { addTimelineComment: command('timeline.add', () => 1) },
        },
    };
    return { bitrix, journal };
};
