import type {
    IBitrixBatchError,
    IBitrixBatchResponseResult,
} from '@lib/bitrix/core/interface/bitrix-api-http.intterface';
import { BulkDuplicateSearch } from '../bulk-duplicate.search';
import {
    BulkDuplicateCancelledError,
    BulkDuplicateQuery,
    BulkDuplicateRunOptions,
} from '../bulk-duplicate.types';

type Params = Record<string, unknown>;
type Responder = (method: string, params: Params) => unknown;

/**
 * Битрикс на заглушке: команды копятся в очередь инстанса и уходят одной
 * пачкой — как у настоящего BatchApiService.
 */
const fakeBitrix = (respond: Responder, failFirst = 0) => {
    let pending: Array<{ cmd: string; method: string; params: Params }> = [];
    let failures = failFirst;
    const calls: number[] = [];
    return {
        calls,
        bitrix: {
            api: {
                addCmdBatch: (cmd: string, method: string, params: Params) => {
                    pending.push({ cmd, method, params });
                },
                callBatchWithConcurrency: (): Promise<
                    IBitrixBatchResponseResult[]
                > => {
                    const batch = pending;
                    pending = [];
                    calls.push(batch.length);
                    if (failures-- > 0) {
                        return Promise.reject(new Error('ECONNRESET'));
                    }
                    const result: Record<string, unknown> = {};
                    const errors: Record<string, IBitrixBatchError> = {};
                    for (const c of batch) {
                        const value = respond(c.method, c.params);
                        if (value instanceof Error) {
                            errors[c.cmd] = {
                                error: 'ERROR',
                                error_description: value.message,
                            };
                        } else {
                            result[c.cmd] = value;
                        }
                    }
                    return Promise.resolve([
                        {
                            result,
                            result_error: errors,
                            result_total: [],
                            result_next: [],
                        },
                    ]);
                },
            },
        },
    };
};

const query = (
    key: string,
    patch: Partial<BulkDuplicateQuery>,
): BulkDuplicateQuery => ({
    key,
    inns: [],
    phones: [],
    emails: [],
    titles: [],
    ...patch,
});

const options = (
    patch: Partial<BulkDuplicateRunOptions> = {},
): BulkDuplicateRunOptions => ({
    batchSize: 50,
    pauseMs: 0,
    sleep: () => Promise.resolve(),
    ...patch,
});

const filterOf = (params: Params): Params => (params.filter ?? {}) as Params;

/** Портал: ИНН у компании 5 в реквизите, телефон у контакта 20 из компании 9. */
const portal: Responder = (method, params) => {
    const filter = filterOf(params);
    if (method === 'crm.requisite.list') {
        return [{ ENTITY_TYPE_ID: '4', ENTITY_ID: '5', RQ_INN: '7707083893' }];
    }
    if (method === 'crm.duplicate.findbycomm') {
        return params.type === 'PHONE' ? { CONTACT: [20] } : [];
    }
    if (method === 'crm.company.list' && filter['=TITLE']) return [];
    if (method === 'crm.company.list' && filter.UF_CRM_OP_INN) return [];
    if (method === 'crm.company.list') {
        return (filter.ID as number[]).map(id => ({
            ID: String(id),
            TITLE: `Компания ${id}`,
            ASSIGNED_BY_ID: '1',
            ORIGINATOR_ID: id === 9 ? 'april-import' : '',
            ORIGIN_ID: id === 9 ? 'imp7:3' : '',
        }));
    }
    if (method === 'crm.contact.list') {
        return [
            { ID: '20', NAME: 'Анна', COMPANY_ID: '9', ASSIGNED_BY_ID: '2' },
        ];
    }
    return new Error(`нет ответа на ${method}`);
};

describe('BulkDuplicateSearch', () => {
    it('раскладывает совпадения по компаниям с признаком и значением, дозапрашивает названия', async () => {
        const { bitrix, calls } = fakeBitrix(portal);
        const result = await new BulkDuplicateSearch(bitrix, options()).run(
            [
                query('inn:7707083893', {
                    inns: ['7707083893'],
                    phones: ['9281112233'],
                    titles: ['Сбер'],
                }),
                query('title:новая', { titles: ['Новая'], emails: ['x@y.ru'] }),
            ],
            ['UF_CRM_OP_INN'],
        );

        expect(result.results[0].matches).toEqual([
            expect.objectContaining({
                entityType: 'COMPANY',
                id: 5,
                title: 'Компания 5',
                via: 'inn',
                value: '7707083893',
                source: 'RQ_INN',
            }),
            expect.objectContaining({
                entityType: 'CONTACT',
                id: 20,
                title: 'Анна',
                via: 'phone',
                value: '9281112233',
                companies: [
                    expect.objectContaining({
                        id: 9,
                        title: 'Компания 9',
                        createdByImport: 'imp7',
                    }),
                ],
            }),
        ]);
        expect(result.results[1]).toEqual({ key: 'title:новая', matches: [] });
        // поиск (5 команд) → дозапрос (2) → компании контактов (1)
        expect(calls).toEqual([5, 2, 1]);
        expect(result.stats).toMatchObject({ commands: 8, requests: 3 });
        expect(result.warnings).toEqual([]);
    });

    it('пачки по batchSize с паузой между ними и прогрессом по фазам', async () => {
        const { bitrix, calls } = fakeBitrix(() => []);
        const sleep = jest.fn(() => Promise.resolve());
        const progress: string[] = [];
        await new BulkDuplicateSearch(
            bitrix,
            options({
                batchSize: 2,
                pauseMs: 3000,
                sleep,
                onProgress: p => {
                    progress.push(`${p.phase}:${p.done}/${p.total}`);
                },
            }),
        ).run(
            [
                query('a', {
                    phones: ['9000000001', '9000000002', '9000000003'],
                }),
            ],
            [],
        );
        expect(calls).toEqual([2, 1]);
        expect(sleep).toHaveBeenCalledTimes(1);
        expect(sleep).toHaveBeenCalledWith(3000);
        expect(progress).toEqual(['search:2/3', 'search:3/3']);
    });

    it('отмена перед пачкой прерывает прогон', async () => {
        const { bitrix, calls } = fakeBitrix(() => []);
        let checks = 0;
        await expect(
            new BulkDuplicateSearch(
                bitrix,
                options({ batchSize: 1, isCancelled: () => ++checks > 1 }),
            ).run([query('a', { phones: ['9000000001', '9000000002'] })], []),
        ).rejects.toBeInstanceOf(BulkDuplicateCancelledError);
        expect(calls).toEqual([1]);
    });

    it('не дошедшая пачка повторяется; ошибки команд — предупреждения', async () => {
        const { bitrix, calls } = fakeBitrix(
            (method, params) =>
                filterOf(params)['=TITLE'] ? new Error('ACCESS_DENIED') : [],
            1,
        );
        const result = await new BulkDuplicateSearch(bitrix, options()).run(
            [query('a', { titles: ['Сбер'] })],
            [],
        );
        expect(calls).toEqual([1, 1]);
        expect(result.stats.requests).toBe(2);
        expect(result.warnings).toEqual([
            'crm.company.list (=TITLE): ACCESS_DENIED',
        ]);
    });

    it('пачка не дошла дважды — исключение, а не «дублей нет»', async () => {
        const { bitrix } = fakeBitrix(() => [], 2);
        await expect(
            new BulkDuplicateSearch(bitrix, options()).run(
                [query('a', { phones: ['9000000001'] })],
                [],
            ),
        ).rejects.toThrow(/Битрикс не ответил/);
    });

    it('переполненный список по названию пересылается по одному значению', async () => {
        const full = Array.from({ length: 50 }, (_, i) => ({
            ID: String(i + 1),
            TITLE: 'Ромашка',
        }));
        const { bitrix, calls } = fakeBitrix((method, params) => {
            const titles = filterOf(params)['=TITLE'] as string[] | undefined;
            if (!titles) return [];
            if (titles.length > 1) return full;
            return titles[0] === 'Ромашка' ? full.slice(0, 2) : [];
        });
        const result = await new BulkDuplicateSearch(bitrix, options()).run(
            [
                query('r', { titles: ['Ромашка'] }),
                query('l', { titles: ['Лютик'] }),
            ],
            [],
        );
        expect(calls).toEqual([1, 2]);
        expect(result.results[0].matches.length).toBe(50);
        expect(result.results[1].matches).toEqual([]);
    });
});
