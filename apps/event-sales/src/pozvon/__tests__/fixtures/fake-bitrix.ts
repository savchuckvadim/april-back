import { BitrixService } from '@/modules/bitrix';
import { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import {
    FakeBitrixOptions,
    FakeCommand,
    FakeEntity,
    FakeMessage,
    FakeWrite,
} from './fake-bitrix.types';
import { FakeRow, matchesFilter } from './fake-filter';

export { fakePortal } from './fake-portal';
export type { FakeRow } from './fake-filter';
export type { FakeBitrixOptions, FakeCommand } from './fake-bitrix.types';

/**
 * Двойник Битрикса для тестов записи прозвона: хранит сделки, компании,
 * задачи и элементы смартов, применяет пакеты и одиночные вызовы и умеет
 * главное — ОТКАТИТЬ пакет целиком, ответив успехом, как это делает Битрикс
 * при ошибке базы в одной команде (gsv, сделка 143623, 17.12.2026).
 */

const CHUNK = 50;

/** Задача в ответе Битрикса — camelCase. */
const taskRow = (row: FakeRow): FakeRow => ({
    id: String(row.ID),
    status: row.STATUS,
    responsibleId: row.RESPONSIBLE_ID,
});

export const fakeBitrix = (options: FakeBitrixOptions = {}) => {
    const store = (rows: FakeRow[] | undefined, idKey: string) =>
        new Map((rows ?? []).map(row => [Number(row[idKey]), { ...row }]));
    const stores: Record<FakeEntity, Map<number, FakeRow>> = {
        deal: store(
            options.deals?.map(row => ({ CLOSED: 'N', ...row })),
            'ID',
        ),
        company: store(options.companies, 'ID'),
        task: store(options.tasks, 'ID'),
        item: store(options.items, 'id'),
    };
    let nextId = options.nextDealId ?? 900;
    const queue: Array<{
        key: string;
        write?: FakeCommand;
        read?: () => unknown;
        send?: () => void;
    }> = [];
    const writes: FakeWrite[] = [];
    /** Стадии сделки по порядку записи — видно круг «Дозвон → Прозвон». */
    const stageHistory = new Map<number, string[]>();
    const counters = { batchCalls: 0, singleWrites: 0, reads: 0 };
    const timeline: FakeMessage[] = [];
    const pushes: FakeMessage[] = [];

    const apply = (
        command: FakeCommand,
        via: FakeWrite['via'],
    ): number | true => {
        const rows = stores[command.entity];
        if (command.kind === 'set') {
            const id = nextId++;
            rows.set(id, { ID: id, CLOSED: 'N', ...command.fields });
            writes.push({ ...command, id, via });
            return id;
        }
        const row = rows.get(command.id) ?? { ID: command.id };
        if (command.kind === 'complete') {
            // Задача с контролем после завершения встаёт в «Ждёт контроля».
            row.STATUS = row.CONTROL === 'Y' ? '4' : '5';
        } else if (command.kind === 'approve') {
            row.STATUS = '5';
        } else {
            Object.assign(row, command.fields);
        }
        rows.set(command.id, row);
        if (command.entity === 'deal' && 'STAGE_ID' in command.fields) {
            const list = stageHistory.get(command.id) ?? [];
            list.push(String(command.fields.STAGE_ID));
            stageHistory.set(command.id, list);
        }
        writes.push({ ...command, via });
        return true;
    };

    const callBatchWithConcurrency = jest.fn(() => {
        counters.batchCalls++;
        const commands = queue.splice(0);
        const results: IBitrixBatchResponseResult[] = [];
        for (let i = 0; i < commands.length; i += CHUNK) {
            const chunk = commands.slice(i, i + CHUNK);
            const rollback = chunk.some(
                ({ write }) => !!write && options.rollbackIf?.(write) === true,
            );
            const result: Record<string, unknown> = {};
            const errors: Record<string, unknown> = {};
            for (const { key, write, read, send } of chunk) {
                if (read) {
                    if (options.failTaskList) {
                        errors[key] = { error: 'OPERATION_TIME_LIMIT' };
                    } else {
                        result[key] = read();
                    }
                    continue;
                }
                send?.();
                // Откат: на словах успех и даже выданный id, на деле — ничего.
                result[key] = !write
                    ? true
                    : rollback
                      ? write.kind === 'set'
                          ? nextId++
                          : true
                      : apply(write, 'batch');
            }
            results.push({
                result,
                result_error: Object.keys(errors).length ? errors : [],
                result_total: [],
                result_next: [],
            } as unknown as IBitrixBatchResponseResult);
        }
        return Promise.resolve(results);
    });

    const select = (entity: FakeEntity, filter: FakeRow = {}): FakeRow[] =>
        [...stores[entity].values()]
            .filter(row => matchesFilter(row, filter))
            .map(row => ({ ...row }));

    const all = (entity: FakeEntity) =>
        jest.fn((filter: FakeRow) => {
            counters.reads++;
            return options.failReads
                ? Promise.reject(new Error('Bitrix read 500'))
                : Promise.resolve(select(entity, filter));
        });

    /** Одна страница списка — как `crm.*.list`: `{ result }`. */
    const getList = (entity: FakeEntity) =>
        jest.fn((filter: FakeRow) =>
            all(entity)(filter).then(rows => ({ result: rows })),
        );

    /** Элементы одного смарта. */
    const smartItems = (entityTypeId: string, filter?: FakeRow) =>
        all('item')({ ...filter, entityTypeId });

    const single = (command: FakeCommand) => {
        counters.singleWrites++;
        if (options.failSingleIf?.(command))
            return Promise.reject(new Error('Bitrix 400'));
        const applied = apply(command, 'single');
        return Promise.resolve(
            command.kind === 'set' ? { result: applied } : applied,
        );
    };

    const command = (
        entity: FakeEntity,
        kind: FakeCommand['kind'],
        id: number | string,
        fields: FakeRow = {},
    ): FakeCommand => ({ entity, kind, id: Number(id), fields });

    const crm = (entity: 'deal' | 'company') => ({
        all: all(entity),
        getList: getList(entity),
        update: jest.fn((id: number, fields: FakeRow) =>
            single(command(entity, 'update', id, fields)),
        ),
        set: jest.fn((fields: FakeRow) =>
            single(command(entity, 'set', 0, fields)),
        ),
        get: jest.fn((id: number) =>
            Promise.resolve({
                ...(stores[entity].get(Number(id)) ?? { ID: id }),
            }),
        ),
    });

    const crmBatch = (entity: 'deal' | 'company') => ({
        update: (key: string, id: number, fields: FakeRow) =>
            queue.push({ key, write: command(entity, 'update', id, fields) }),
        set: (key: string, fields: FakeRow) =>
            queue.push({ key, write: command(entity, 'set', 0, fields) }),
    });

    const bitrix = {
        api: { callBatchWithConcurrency },
        batch: {
            deal: crmBatch('deal'),
            company: crmBatch('company'),
            task: {
                getList: (key: string, filter: FakeRow) =>
                    queue.push({
                        key,
                        // Команда пакета отдаёт одну страницу.
                        read: () => ({
                            tasks: select('task', filter)
                                .slice(0, CHUNK)
                                .map(taskRow),
                        }),
                    }),
                complete: (key: string, id: number) =>
                    queue.push({ key, write: command('task', 'complete', id) }),
            },
            item: {
                update: (
                    key: string,
                    id: number,
                    _entityTypeId: number,
                    fields: FakeRow,
                ) =>
                    queue.push({
                        key,
                        write: command('item', 'update', id, fields),
                    }),
            },
            timeline: {
                addTimelineComment: (key: string, data: FakeRow) =>
                    queue.push({
                        key,
                        send: () =>
                            timeline.push({
                                to: `${String(data.ENTITY_TYPE)}:${String(data.ENTITY_ID)}`,
                                text: String(data.COMMENT),
                            }),
                    }),
            },
        },
        deal: crm('deal'),
        company: crm('company'),
        task: {
            getList: jest.fn((filter: FakeRow) =>
                all('task')(filter).then(rows => ({
                    result: { tasks: rows.map(taskRow) },
                })),
            ),
            getAll: jest.fn((filter: FakeRow) =>
                all('task')(filter).then(rows => ({
                    tasks: rows.map(taskRow),
                    total: rows.length,
                })),
            ),
            complete: jest.fn((id: number) =>
                single(command('task', 'complete', id)),
            ),
            approve: jest.fn((id: number) =>
                single(command('task', 'approve', id)),
            ),
        },
        item: {
            listAll: jest.fn(smartItems),
            list: jest.fn((entityTypeId: string, filter: FakeRow) =>
                smartItems(entityTypeId, filter).then(items => ({
                    result: { items },
                })),
            ),
            update: jest.fn((id: number, _entityTypeId: number, f: FakeRow) =>
                single(command('item', 'update', id, f)),
            ),
        },
        imNotify: {
            systemAdd: jest.fn((data: FakeRow) => {
                pushes.push({
                    to: String(data.USER_ID),
                    text: String(data.MESSAGE),
                });
                return Promise.resolve({ result: 1 });
            }),
        },
    } as unknown as BitrixService;

    return {
        bitrix,
        deal: (id: number) => stores.deal.get(id),
        company: (id: number) => stores.company.get(id),
        task: (id: number) => stores.task.get(id),
        item: (id: number) => stores.item.get(id),
        writes,
        stageHistory,
        counters,
        timeline,
        pushes,
    };
};
