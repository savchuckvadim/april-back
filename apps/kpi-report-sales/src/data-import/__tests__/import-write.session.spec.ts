import {
    ImportCompanyDraft,
    ImportCompanyPlan,
    ImportContactDraft,
    ImportWriteFieldMap,
} from '@lib/data-import';
import { ImportBatchSender } from '../write/import-batch.sender';
import { ImportMergeReader } from '../write/import-merge.reader';
import { ImportOriginLookup } from '../write/import-origin.lookup';
import { ImportRecovery } from '../write/import-recovery';
import {
    ImportWriteSession,
    ImportWriteStep,
} from '../write/import-write.session';
import { crmMemory, FakeBitrix, FakeHandler } from './fixtures/fake-bitrix';

const contact = (row: number): ImportContactDraft => ({
    rowNumbers: [row],
    lastName: 'Иванов',
    name: 'Иван',
    secondName: null,
    position: null,
    phones: [],
    emails: [],
});

const company = (i: number, contacts: number[]): ImportCompanyDraft => ({
    groupKey: `g${i}`,
    rowNumbers: [contacts[0] ?? 100 + i],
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
    competitors: [],
    comment: null,
    phones: [],
    emails: [],
    contacts: contacts.map(contact),
});

const plan = (
    i: number,
    patch: Partial<ImportCompanyPlan> = {},
): ImportCompanyPlan => ({
    groupKey: `g${i}`,
    index: i,
    action: 'create',
    responsibleId: 7,
    targetCompanyId: null,
    warnings: [],
    ...patch,
});

const MAP: ImportWriteFieldMap = {
    fields: {},
    competitorItemIds: {},
    contactCompetitorItemIds: {},
    listNameItemIds: {},
};

const setup = (
    companies: ImportCompanyDraft[],
    plans: ImportCompanyPlan[],
    options: {
        batchSize?: number;
        handler?: FakeHandler;
        cancelled?: boolean;
        map?: ImportWriteFieldMap;
    } = {},
) => {
    const memory = crmMemory();
    const bitrix = new FakeBitrix(options.handler ?? memory.handler);
    const sender = new ImportBatchSender(bitrix, 0);
    const batchSize = options.batchSize ?? 50;
    const steps: ImportWriteStep[] = [];
    const inflight: string[][] = [];
    const session = new ImportWriteSession(
        {
            importId: 'imp1',
            companies,
            plans,
            map: options.map ?? MAP,
            presets: { org: 1, ip: 3 },
            written: new Map(),
            recovered: new Map(),
            batchSize,
        },
        sender,
        new ImportMergeReader(sender, batchSize),
        new ImportRecovery(new ImportOriginLookup(sender, batchSize), 'imp1'),
        {
            isCancelled: () => Promise.resolve(options.cancelled ?? false),
            beforeBatch: keys => {
                inflight.push([...keys]);
                return Promise.resolve();
            },
            afterBatch: done => {
                steps.push(...done);
                return Promise.resolve(true);
            },
        },
    );
    return { session, bitrix, memory, steps, inflight };
};

describe('ImportWriteSession', () => {
    it('группа компании не делится между пачками; всё создаётся с метками, шаги по каждой компании', async () => {
        const companies = [
            company(0, [2, 3]),
            company(1, [4]),
            company(2, [5, 6]),
        ];
        const { session, bitrix, steps, memory } = setup(
            companies,
            companies.map((_, i) => plan(i)),
            {
                batchSize: 4,
            },
        );
        expect(await session.run()).toBe('done');
        // 3 + 2 > 4 → вторая компания уходит своей пачкой и т.д.
        expect(bitrix.batches.map(b => b.map(c => c.cmd))).toEqual([
            ['c0', 'k0_2', 'k0_3'],
            ['c1', 'k1_4'],
            ['c2', 'k2_5', 'k2_6'],
        ]);
        expect(steps.map(s => [s.groupKey, s.written?.ok])).toEqual([
            ['g0', true],
            ['g1', true],
            ['g2', true],
        ]);
        expect(memory.rows.filter(r => r.entity === 'company')).toHaveLength(3);
        expect(memory.rows.filter(r => r.entity === 'contact')).toHaveLength(5);
    });

    it('пачка не дошла, но выполнилась: по метке находит созданное и не создаёт дублей', async () => {
        const companies = [company(0, [2, 3])];
        const { session, bitrix, memory, steps } = setup(companies, [plan(0)]);
        bitrix.failNext = { executeAnyway: true };
        expect(await session.run()).toBe('done');
        expect(memory.rows.filter(r => r.entity === 'company')).toHaveLength(1);
        expect(memory.rows.filter(r => r.entity === 'contact')).toHaveLength(2);
        expect(steps[0].written?.companyId).toBe(memory.rows[0].id);
        expect(Object.keys(steps[0].written?.contactIds ?? {})).toEqual([
            '2',
            '3',
        ]);
    });

    it('пачка не дошла и не выполнилась: повтор создаёт всё один раз', async () => {
        const companies = [company(0, [2])];
        const { session, bitrix, memory } = setup(companies, [plan(0)]);
        bitrix.failNext = { executeAnyway: false };
        expect(await session.run()).toBe('done');
        expect(memory.rows).toHaveLength(2);
    });

    it('компания не создалась — созданный контакт удаляется, компания не отмечается записанной', async () => {
        const memory = crmMemory();
        const handler: FakeHandler = (method, params, cmd) =>
            method === 'crm.company.add'
                ? { error: 'Access denied' }
                : memory.handler(method, params, cmd);
        const { session, steps, bitrix } = setup([company(0, [2])], [plan(0)], {
            handler,
        });
        await session.run();
        expect(steps[0].written).toBeNull();
        expect(steps[0].errors[0]).toContain('Access denied');
        expect(bitrix.executed('crm.contact.delete')).toHaveLength(1);
        expect(memory.rows).toHaveLength(0);
    });

    it('контакты, не влезшие в пачку, уходят следом с настоящим ID компании', async () => {
        const { session, bitrix, steps } = setup(
            [company(0, [2, 3, 4])],
            [plan(0)],
            { batchSize: 2 },
        );
        await session.run();
        const deferred = bitrix.executed('crm.contact.add').slice(1);
        expect(
            deferred.map(
                c => (c.params.fields as Record<string, unknown>).COMPANY_ID,
            ),
        ).toEqual([steps[0].written?.companyId, steps[0].written?.companyId]);
        expect(Object.keys(steps[0].written?.contactIds ?? {})).toHaveLength(3);
    });

    it('пропуск — без запросов; остановка — до следующей пачки', async () => {
        const skip = setup([company(0, [2])], [plan(0, { action: 'skip' })]);
        await skip.session.run();
        expect(skip.bitrix.batches).toEqual([]);
        expect(skip.steps[0].written?.action).toBe('skip');

        const cancelled = setup([company(0, [2])], [plan(0)], {
            cancelled: true,
        });
        expect(await cancelled.session.run()).toBe('cancelled');
        expect(cancelled.bitrix.batches).toEqual([]);
    });

    it('дописывание: компания портала читается перед пачкой, контакты привязываются к ней', async () => {
        const memory = crmMemory();
        const handler: FakeHandler = (method, params, cmd) =>
            method === 'crm.company.list'
                ? {
                      result: [
                          { ID: '500', ASSIGNED_BY_ID: '42', COMMENTS: '' },
                      ],
                  }
                : memory.handler(method, params, cmd);
        const merged = company(0, [2]);
        merged.comment = 'примечание';
        const { session, bitrix, steps } = setup(
            [merged],
            [
                plan(0, {
                    action: 'merge',
                    targetCompanyId: 500,
                    responsibleId: null,
                }),
            ],
            { handler },
        );
        await session.run();
        const update = bitrix.executed('crm.company.update')[0];
        expect(update.params.id).toBe(500);
        const added = bitrix.executed('crm.contact.add')[0].params
            .fields as Record<string, unknown>;
        expect(added).toMatchObject({ COMPANY_ID: 500, ASSIGNED_BY_ID: 42 });
        expect(steps[0].written).toMatchObject({
            action: 'merge',
            ok: true,
            companyId: 500,
        });
    });

    const contactMap: ImportWriteFieldMap = {
        ...MAP,
        fields: {
            amount: {
                target: 'amount',
                fieldName: 'UF_AMOUNT',
                kind: 'money',
            },
            contactAmount: {
                target: 'contactAmount',
                fieldName: 'UF_C_AMOUNT',
                kind: 'money',
            },
        },
    };

    it('отложенные контакты тоже получают свои поля', async () => {
        const item = company(0, [2, 3, 4]);
        item.contacts = item.contacts.map(c => ({ ...c, amount: 5 }));
        const { session, bitrix } = setup([item], [plan(0)], {
            batchSize: 2,
            map: contactMap,
        });
        await session.run();
        expect(
            bitrix
                .executed('crm.contact.add')
                .map(
                    c =>
                        (c.params.fields as Record<string, unknown>)
                            .UF_C_AMOUNT,
                ),
        ).toEqual(['5|RUB', '5|RUB', '5|RUB']);
    });

    it('чтение компаний для дописывания — без полей контакта', async () => {
        const memory = crmMemory();
        const handler: FakeHandler = (method, params, cmd) =>
            method === 'crm.company.list'
                ? { result: [{ ID: '500', ASSIGNED_BY_ID: '42' }] }
                : memory.handler(method, params, cmd);
        const { session, bitrix } = setup(
            [company(0, [2])],
            [plan(0, { action: 'merge', targetCompanyId: 500 })],
            { handler, map: contactMap },
        );
        await session.run();
        const select = bitrix.executed('crm.company.list')[0].params.select;
        expect(select).toContain('UF_AMOUNT');
        expect(select).not.toContain('UF_C_AMOUNT');
    });
});
