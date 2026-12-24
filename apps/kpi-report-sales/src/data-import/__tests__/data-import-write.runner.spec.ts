import { PBXService } from '@lib/pbx';
import { ImportCompanyDraft } from '@lib/data-import';
import { DATA_IMPORT_STATUS } from '../constants/data-import.const';
import { DataImportNotifier } from '../services/data-import.notifier';
import { DataImportSettingsResolver } from '../services/data-import-settings.resolver';
import { DataImportRollbackRunner } from '../write/data-import-rollback.runner';
import { DataImportWriteRunner } from '../write/data-import-write.runner';
import { crmMemory, FakeBitrix } from './fixtures/fake-bitrix';
import { DOMAIN, makeSession, makeStore } from './fixtures/data-import.fakes';

const company = (i: number): ImportCompanyDraft => ({
    groupKey: `title:c${i}`,
    rowNumbers: [i + 2],
    title: `Компания ${i}`,
    inn: null,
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
    competitors:
        i === 0
            ? [
                  {
                      raw: 'Неведомое',
                      brand: 'other',
                      kit: null,
                      recognized: false,
                  },
              ]
            : [],
    comment: null,
    phones: [],
    emails: [],
    contacts: [
        {
            rowNumbers: [i + 2],
            lastName: 'Иванов',
            name: 'Иван',
            secondName: null,
            position: null,
            phones: [],
            emails: [],
        },
    ],
});

const SETTINGS = { batchSize: 50, pauseMs: 0, maxParallel: 1, maxRows: 100 };
const JOB = {
    domain: DOMAIN,
    importId: 'imp1',
    runId: 'w1',
    requesterUserId: '20',
};

const setup = async (companies: ImportCompanyDraft[]) => {
    const { store, writeStore } = makeStore();
    await store.saveSession(
        makeSession({
            status: DATA_IMPORT_STATUS.write_queued,
            writeRunId: 'w1',
            writeStartedByUserId: '20',
            writeOptions: {
                responsibleIds: [5],
                choice: {
                    newCompanies: 'create',
                    matchedCompanies: 'merge',
                    overrides: {},
                },
            },
        }),
    );
    await store.saveAnalysis(DOMAIN, 'imp1', { companies, issues: [] });
    await store.saveDuplicates(DOMAIN, 'imp1', {
        summary: {} as never,
        companies: [],
    });
    const memory = crmMemory();
    const bitrix = new FakeBitrix(memory.handler, method =>
        method === 'crm.company.fields' ? { result: {} } : { result: [] },
    );
    const pbx = {
        init: jest.fn().mockResolvedValue({
            bitrix,
            PortalModel: {
                getCompanyFieldByCode: () => undefined,
                getContactField: () => undefined,
                getFieldBitrixId: () => '',
            },
        }),
    } as unknown as PBXService;
    const settings = {
        fieldMapOverride: jest
            .fn()
            .mockResolvedValue({ override: {}, warnings: [] }),
    } as unknown as DataImportSettingsResolver;
    const notifier = { notify: jest.fn() };
    const runner = new DataImportWriteRunner(
        store,
        writeStore,
        settings,
        pbx,
        notifier as unknown as DataImportNotifier,
    );
    const rollback = new DataImportRollbackRunner(
        store,
        writeStore,
        pbx,
        notifier as unknown as DataImportNotifier,
    );
    return { store, writeStore, memory, bitrix, runner, rollback, notifier };
};

describe('DataImportWriteRunner', () => {
    it('записывает, копит итог, отмечает записанное, шлёт итог в колокольчик и WS', async () => {
        const { runner, store, writeStore, memory, bitrix, notifier } =
            await setup([company(0), company(1)]);
        const renew = jest.fn().mockResolvedValue(true);
        await runner.run(JOB, SETTINGS, renew);

        expect((await store.getSession(DOMAIN, 'imp1'))?.status).toBe(
            'write_done',
        );
        const summary = await writeStore.getSummary(DOMAIN, 'imp1');
        expect(summary).toMatchObject({
            companies: 2,
            created: 2,
            contactsCreated: 2,
            failed: 0,
        });
        expect(summary?.unrecognizedCompetitors).toEqual(['Неведомое']);
        expect((await writeStore.getWritten(DOMAIN, 'imp1')).size).toBe(2);
        expect(await writeStore.getInflight(DOMAIN, 'imp1')).toEqual([]);
        expect(renew).toHaveBeenCalled();
        expect(
            memory.rows.filter(r => r.entity === 'company')[0].fields
                .ASSIGNED_BY_ID,
        ).toBe(5);
        const bell = bitrix.calls.find(
            c => c.method === 'im.notify.system.add',
        );
        expect(bell?.params.USER_ID).toBe(20);
        expect(String(bell?.params.MESSAGE)).toContain('Создано компаний: 2');
        expect(notifier.notify).toHaveBeenCalledWith(
            'data-import:write:done',
            expect.objectContaining({ status: 'write_done' }),
            undefined,
        );
    });

    it('продолжение пропускает записанное; откат удаляет созданное и обнуляет отметки', async () => {
        const { runner, store, writeStore, memory, rollback } = await setup([
            company(0),
            company(1),
        ]);
        await runner.run(JOB, SETTINGS, () => Promise.resolve(true));
        await runner.run(JOB, SETTINGS, () => Promise.resolve(true));
        expect(memory.rows.filter(r => r.entity === 'company')).toHaveLength(2);

        await store.patchSession(DOMAIN, 'imp1', {
            status: DATA_IMPORT_STATUS.rollback_queued,
        });
        await rollback.run(JOB, SETTINGS, () => Promise.resolve(true));
        expect(memory.rows).toHaveLength(0);
        expect((await store.getSession(DOMAIN, 'imp1'))?.status).toBe(
            'rollback_done',
        );
        expect(
            await writeStore.getRollbackSummary(DOMAIN, 'imp1'),
        ).toMatchObject({
            companiesDeleted: 2,
            contactsDeleted: 2,
        });
        expect((await writeStore.getWritten(DOMAIN, 'imp1')).size).toBe(0);
    });

    it('остановка до начала — write_cancelled, в Битрикс ничего', async () => {
        const { runner, store, memory } = await setup([company(0)]);
        await store.setCancelRequested(DOMAIN, 'imp1', true);
        await runner.run(JOB, SETTINGS, () => Promise.resolve(true));
        expect((await store.getSession(DOMAIN, 'imp1'))?.status).toBe(
            'write_cancelled',
        );
        expect(memory.rows).toHaveLength(0);
    });

    it('место потеряно после пачки — write_failed с текстом, продолжить можно', async () => {
        const { runner, store } = await setup([company(0)]);
        await runner.run(JOB, SETTINGS, () => Promise.resolve(false));
        const session = await store.getSession(DOMAIN, 'imp1');
        expect(session?.status).toBe('write_failed');
        expect(session?.error).toContain('продолжение');
    });
});
