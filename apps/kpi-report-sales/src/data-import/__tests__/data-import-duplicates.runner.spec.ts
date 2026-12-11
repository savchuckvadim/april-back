import {
    BulkDuplicateSearchOptions,
    BulkDuplicateSearchService,
} from '@lib/portal-lib/pbx-duplicate/bulk/bulk-duplicate-search.service';
import {
    BulkDuplicateCancelledError,
    BulkDuplicateResult,
} from '@lib/portal-lib/pbx-duplicate/bulk/bulk-duplicate.types';
import { DuplicateEntityType } from '@lib/portal-lib/pbx-duplicate/type/duplicate.type';
import { ImportCompanyDraft } from '@lib/data-import';
import { DATA_IMPORT_STATUS } from '../constants/data-import.const';
import { DataImportDuplicatesRunner } from '../duplicates/data-import-duplicates.runner';
import { DataImportNotifier } from '../services/data-import.notifier';
import { DataImportSettingsResolver } from '../services/data-import-settings.resolver';
import { DOMAIN, makeSession, makeStore } from './fixtures/data-import.fakes';

const company = (groupKey: string, inn: string | null): ImportCompanyDraft => ({
    groupKey,
    rowNumbers: [2],
    title: groupKey,
    inn,
    requisiteType: null,
    canCreateRequisite: false,
    ipPerson: null,
    region: null,
    legalAddress: null,
    source: null,
    segment: null,
    listName: null,
    amount: null,
    currency: 'RUB',
    competitors: [],
    comment: null,
    phones: [],
    emails: [],
    contacts: [],
});

const SETTINGS = { batchSize: 10, pauseMs: 1000, maxParallel: 3, maxRows: 100 };
const JOB = {
    domain: DOMAIN,
    importId: 'imp1',
    runId: 'run1',
    requesterUserId: '10',
    socketId: 's1',
};

const RESULT: BulkDuplicateResult = {
    results: [
        {
            key: 'inn:7707083893',
            matches: [
                {
                    entityType: DuplicateEntityType.COMPANY,
                    id: 5,
                    title: 'Сбер',
                    assignedById: 1,
                    via: 'inn',
                    value: '7707083893',
                    source: 'RQ_INN',
                },
            ],
        },
        { key: 'title:новая', matches: [] },
    ],
    stats: { commands: 4, requests: 1, durationMs: 10 },
    warnings: [],
};

const setup = async (search: jest.Mock) => {
    const { store } = makeStore();
    await store.saveSession(
        makeSession({
            status: DATA_IMPORT_STATUS.duplicates_queued,
            runId: 'run1',
        }),
    );
    await store.saveAnalysis(DOMAIN, 'imp1', {
        companies: [
            company('inn:7707083893', '7707083893'),
            company('title:новая', null),
        ],
        issues: [],
    });
    const notifier = {
        notify: jest.fn<void, [string, unknown, string | undefined]>(),
    };
    const settings = {
        legacyCompanyInnFields: jest.fn().mockResolvedValue(['UF_CRM_OLD']),
    };
    const runner = new DataImportDuplicatesRunner(
        store,
        settings as unknown as DataImportSettingsResolver,
        { search } as unknown as BulkDuplicateSearchService,
        notifier as unknown as DataImportNotifier,
    );
    return { store, notifier, runner };
};

describe('DataImportDuplicatesRunner', () => {
    it('проверяет компании загрузки с настройками портала, сохраняет итог и сообщает о готовности', async () => {
        const search = jest.fn(
            async (
                _domain: string,
                _queries: unknown,
                options: BulkDuplicateSearchOptions,
            ) => {
                await options.onProgress?.({
                    phase: 'search',
                    done: 4,
                    total: 4,
                    requests: 1,
                });
                return RESULT;
            },
        );
        const { store, notifier, runner } = await setup(search);

        await runner.run(JOB, SETTINGS);

        expect(search).toHaveBeenCalledWith(
            DOMAIN,
            [
                expect.objectContaining({
                    key: 'inn:7707083893',
                    inns: ['7707083893'],
                }),
                expect.objectContaining({ key: 'title:новая', inns: [] }),
            ],
            expect.objectContaining({
                batchSize: 10,
                pauseMs: 1000,
                legacyCompanyInnFields: ['UF_CRM_OLD'],
            }),
        );
        const session = await store.getSession(DOMAIN, 'imp1');
        expect(session?.status).toBe('duplicates_done');
        expect(session?.duplicates).toMatchObject({
            companies: 2,
            newCompanies: 1,
            withMatches: 1,
        });
        expect(
            (await store.getDuplicates(DOMAIN, 'imp1'))?.companies,
        ).toHaveLength(1);
        expect((await store.getProgress(DOMAIN, 'imp1'))?.percent).toBe(100);
        const events = notifier.notify.mock.calls.map(call => call[0]);
        expect(events).toEqual([
            'data-import:duplicates:progress',
            'data-import:duplicates:done',
        ]);
        expect(notifier.notify.mock.calls[1][2]).toBe('s1');
    });

    it('отмена — статус «остановлена», без ошибки', async () => {
        const { store, runner } = await setup(
            jest.fn().mockRejectedValue(new BulkDuplicateCancelledError()),
        );
        await runner.run(JOB, SETTINGS);
        expect((await store.getSession(DOMAIN, 'imp1'))?.status).toBe(
            'cancelled',
        );
    });

    it('флаг отмены до старта — Битрикс не трогается', async () => {
        const search = jest.fn();
        const { store, runner } = await setup(search);
        await store.setCancelRequested(DOMAIN, 'imp1', true);
        await runner.run(JOB, SETTINGS);
        expect(search).not.toHaveBeenCalled();
        expect((await store.getSession(DOMAIN, 'imp1'))?.status).toBe(
            'cancelled',
        );
    });

    it('ошибка портала — статус с текстом и проброс для Bull', async () => {
        const { store, runner, notifier } = await setup(
            jest.fn().mockRejectedValue(new Error('Битрикс не ответил')),
        );
        await expect(runner.run(JOB, SETTINGS)).rejects.toThrow(
            'Битрикс не ответил',
        );
        expect(await store.getSession(DOMAIN, 'imp1')).toMatchObject({
            status: 'duplicates_failed',
            error: 'Битрикс не ответил',
        });
        expect(notifier.notify.mock.calls[0][0]).toBe(
            'data-import:duplicates:error',
        );
    });

    it('устаревший запуск (другой runId) пропускается', async () => {
        const search = jest.fn();
        const { runner } = await setup(search);
        await runner.run({ ...JOB, runId: 'old' }, SETTINGS);
        expect(search).not.toHaveBeenCalled();
    });
});
