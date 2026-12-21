/**
 * Моки дайджеста дня для тестов use-case'а: api портала (события дня, затем
 * план на день), PBX, кэш партиций в памяти, конверт результата; выборка
 * сотрудников; строки телефонии из Битрикса (`fetchAirtimeRows`).
 */
import * as voximplant from '../../airtime/lib/voximplant-fetch.util';
import type { VoximplantAirtimeRow } from '../../airtime/types/airtime-statistic.type';
import { portalModelMock } from './digest-list-fields.fixture';

export const DIGEST_DAY = '2026-10-14';

export const listPage = (rows: Record<string, unknown>[]) => ({
    result: rows,
    total: rows.length,
});

export const createDigestMocks = (
    options: {
        dayRows?: Record<string, unknown>[];
        plannedRows?: Record<string, unknown>[];
        cache?: Record<string, unknown>;
    } = {},
) => {
    const api = {
        // Порядок вызовов: события дня, затем план на день.
        call: jest
            .fn<Promise<unknown>, [string, Record<string, unknown>]>()
            .mockResolvedValueOnce(listPage(options.dayRows ?? []))
            .mockResolvedValueOnce(listPage(options.plannedRows ?? [])),
        addCmdBatch: jest.fn(),
        callBatchWithConcurrency: jest.fn(() => Promise.resolve([])),
    };
    const pbx = {
        init: jest.fn(() =>
            Promise.resolve({
                portal: { id: 1 },
                bitrix: { api },
                PortalModel: portalModelMock(),
            }),
        ),
    };
    const store = new Map<string, unknown>(Object.entries(options.cache ?? {}));
    const partitions = {
        get: jest.fn((_domain: string, key: string) =>
            Promise.resolve(store.get(key) ?? null),
        ),
        set: jest.fn((_domain: string, key: string, data: unknown) => {
            store.set(key, data);
            return Promise.resolve();
        }),
    };
    const results = { setReady: jest.fn(() => Promise.resolve()) };
    return { api, pbx, partitions, results, store };
};

export const digestFilters = (ids: string[]) => ({
    kind: 'day' as const,
    date: DIGEST_DAY,
    departament: ids.map(id => ({ ID: id, NAME: 'Иван', LAST_NAME: `П${id}` })),
});

/** Строки телефонии, которые «вернёт Битрикс» старому пути звонков. */
export const mockVoxRows = (
    rows: readonly VoximplantAirtimeRow[],
    truncated = false,
) =>
    jest.spyOn(voximplant, 'fetchAirtimeRows').mockResolvedValue({
        rows: [...rows],
        truncated,
        total: rows.length,
        duplicates: 0,
    });
