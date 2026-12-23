import { BitrixService } from '@/modules/bitrix';
import { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';

/**
 * Двойник Битрикса для тестов записи прозвона: хранит сделки и компании,
 * применяет пакеты и одиночные вызовы и умеет главное — ОТКАТИТЬ пакет
 * целиком, ответив успехом, как это делает Битрикс при ошибке базы в одной
 * команде (gsv, сделка 143623, 17.12.2026).
 */

export type FakeRow = Record<string, unknown>;
export type FakeEntity = 'deal' | 'company';

/** Команда записи — пакетная или одиночная. */
export interface FakeCommand {
    entity: FakeEntity;
    kind: 'update' | 'set';
    /** 0 у создания. */
    id: number;
    fields: FakeRow;
}

/** Применённая запись: как и чем дошла. */
export interface FakeWrite extends FakeCommand {
    via: 'batch' | 'single';
}

export interface FakeBitrixOptions {
    deals?: FakeRow[];
    companies?: FakeRow[];
    /** Пакет с такой командой откатывается ЦЕЛИКОМ, а отвечает успехом. */
    rollbackIf?: (command: FakeCommand) => boolean;
    /** Одиночная запись падает. */
    failSingleIf?: (command: FakeCommand) => boolean;
    /** Все чтения падают. */
    failReads?: boolean;
    /** Первый id новых сделок. */
    nextDealId?: number;
}

const CHUNK = 50;

export const fakeBitrix = (options: FakeBitrixOptions = {}) => {
    const stores: Record<FakeEntity, Map<number, FakeRow>> = {
        deal: new Map(
            (options.deals ?? []).map(row => [
                Number(row.ID),
                { CLOSED: 'N', ...row },
            ]),
        ),
        company: new Map(
            (options.companies ?? []).map(row => [Number(row.ID), { ...row }]),
        ),
    };
    let nextId = options.nextDealId ?? 900;
    const queue: Array<FakeCommand & { key: string }> = [];
    const writes: FakeWrite[] = [];
    /** Стадии сделки по порядку записи — видно круг «Дозвон → Прозвон». */
    const stageHistory = new Map<number, string[]>();
    const counters = { batchCalls: 0, singleWrites: 0, reads: 0 };

    const apply = (
        command: FakeCommand,
        via: FakeWrite['via'],
    ): number | true => {
        const store = stores[command.entity];
        if (command.kind === 'set') {
            const id = nextId++;
            store.set(id, { ID: id, CLOSED: 'N', ...command.fields });
            writes.push({ ...command, id, via });
            return id;
        }
        const row = store.get(command.id) ?? { ID: command.id };
        Object.assign(row, command.fields);
        store.set(command.id, row);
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
                command => options.rollbackIf?.(command) === true,
            );
            const result: Record<string, unknown> = {};
            for (const command of chunk) {
                // Откат: на словах успех и даже выданный id, на деле — ничего.
                result[command.key] = rollback
                    ? command.kind === 'set'
                        ? nextId++
                        : true
                    : apply(command, 'batch');
            }
            results.push({
                result,
                result_error: [],
                result_total: [],
                result_next: [],
            } as unknown as IBitrixBatchResponseResult);
        }
        return Promise.resolve(results);
    });

    const matches = (row: FakeRow, filter: Record<string, unknown>): boolean =>
        Object.entries(filter).every(([key, value]) => {
            if (key === '=ID')
                return (value as number[]).map(Number).includes(Number(row.ID));
            if (key === '=COMPANY_ID') {
                return (value as number[])
                    .map(Number)
                    .includes(Number(row.COMPANY_ID ?? 0));
            }
            if (key.startsWith('!')) {
                const field = row[key.slice(1)];
                return field !== undefined && field !== null && field !== '';
            }
            const field = row[key];
            return (
                (typeof field === 'string' || typeof field === 'number'
                    ? String(field)
                    : '') === String(value)
            );
        });

    const all = (entity: FakeEntity) =>
        jest.fn((filter: Record<string, unknown>) => {
            counters.reads++;
            if (options.failReads)
                return Promise.reject(new Error('Bitrix read 500'));
            return Promise.resolve(
                [...stores[entity].values()]
                    .filter(row => matches(row, filter))
                    .map(row => ({ ...row })),
            );
        });

    /** Одна страница списка — как `crm.*.list`: `{ result }`. */
    const getList = (entity: FakeEntity) =>
        jest.fn((filter: Record<string, unknown>) =>
            all(entity)(filter).then(rows => ({ result: rows })),
        );

    const single = (entity: FakeEntity, kind: FakeCommand['kind']) =>
        jest.fn(
            (idOrFields: number | string | FakeRow, maybeFields?: FakeRow) => {
                counters.singleWrites++;
                const command: FakeCommand =
                    kind === 'set'
                        ? { entity, kind, id: 0, fields: idOrFields as FakeRow }
                        : {
                              entity,
                              kind,
                              id: Number(idOrFields),
                              fields: maybeFields ?? {},
                          };
                if (options.failSingleIf?.(command))
                    return Promise.reject(new Error('Bitrix 400'));
                const applied = apply(command, 'single');
                return Promise.resolve(
                    kind === 'set' ? { result: applied } : applied,
                );
            },
        );

    const enqueue =
        (entity: FakeEntity, kind: FakeCommand['kind']) =>
        (
            key: string,
            idOrFields: number | string | FakeRow,
            maybeFields?: FakeRow,
        ) => {
            queue.push(
                kind === 'set'
                    ? {
                          key,
                          entity,
                          kind,
                          id: 0,
                          fields: idOrFields as FakeRow,
                      }
                    : {
                          key,
                          entity,
                          kind,
                          id: Number(idOrFields),
                          fields: maybeFields ?? {},
                      },
            );
        };

    const bitrix = {
        api: { callBatchWithConcurrency },
        batch: {
            deal: {
                update: enqueue('deal', 'update'),
                set: enqueue('deal', 'set'),
            },
            company: { update: enqueue('company', 'update') },
        },
        deal: {
            all: all('deal'),
            getList: getList('deal'),
            update: single('deal', 'update'),
            set: single('deal', 'set'),
            get: jest.fn((id: number) =>
                Promise.resolve({
                    ...(stores.deal.get(Number(id)) ?? { ID: id }),
                }),
            ),
        },
        company: {
            all: all('company'),
            getList: getList('company'),
            update: single('company', 'update'),
            get: jest.fn((id: number) =>
                Promise.resolve({
                    ...(stores.company.get(Number(id)) ?? { ID: id }),
                }),
            ),
        },
    } as unknown as BitrixService;

    return {
        bitrix,
        deal: (id: number) => stores.deal.get(id),
        company: (id: number) => stores.company.get(id),
        writes,
        stageHistory,
        counters,
    };
};

/** Слепок портала: воронка «ОП Основная» C97, «Дубль», поля прозвона. */
export const fakePortal = (over?: {
    stages?: Array<{ code: string; bitrixId: string }>;
    /** Код поля → bitrixId (UF-ключ получится `UF_CRM_<bitrixId>`). */
    fields?: Record<string, string>;
}): PortalModel => {
    const fields = over?.fields ?? {
        op_pozvon_last_at: 'POZVON_AT',
        op_pozvon_count: 'POZVON_N',
        op_pozvon_queued_at: 'POZVON_Q',
    };
    return {
        getDealCategoryByCode: () => ({
            bitrixId: '97',
            stages: over?.stages ?? [
                { code: 'sales_duplicate', bitrixId: 'DUPLICATE' },
                { code: 'sales_double', bitrixId: 'APOLOGY' },
            ],
        }),
        getEntityFieldByCode: (_entity: string, code: string) =>
            fields[code] ? { bitrixId: fields[code] } : undefined,
        getTimezone: () => 'Europe/Moscow',
    } as unknown as PortalModel;
};
