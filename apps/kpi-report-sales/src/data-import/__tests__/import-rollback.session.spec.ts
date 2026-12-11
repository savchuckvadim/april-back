import { ImportCompanyDraft } from '@lib/data-import';
import { ImportBatchSender } from '../write/import-batch.sender';
import { ImportOriginLookup } from '../write/import-origin.lookup';
import { ImportRollbackSession } from '../write/import-rollback.session';
import { crmMemory, FakeBitrix } from './fixtures/fake-bitrix';

const company = (row: number, contacts: number[]): ImportCompanyDraft => ({
    groupKey: `g${row}`,
    rowNumbers: [row],
    title: 'T',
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
    contacts: contacts.map(r => ({
        rowNumbers: [r],
        lastName: null,
        name: 'И',
        secondName: null,
        position: null,
        phones: [],
        emails: [],
    })),
});

describe('ImportRollbackSession', () => {
    it('удаляет только сущности с меткой этой загрузки: контакты, затем компании, затем оставшиеся реквизиты', async () => {
        const memory = crmMemory();
        const label = (origin: string) => ({
            ORIGINATOR_ID: 'april-import',
            ORIGIN_ID: origin,
        });
        memory.rows.push(
            { entity: 'company', id: 1, fields: label('imp1:2') },
            // Дубль метки (повтор пачки ядром) — тоже наш.
            { entity: 'company', id: 2, fields: label('imp1:2') },
            { entity: 'contact', id: 10, fields: label('imp1:2') },
            { entity: 'contact', id: 11, fields: label('imp1:3') },
            // Чужие: другая загрузка и сущность без метки.
            { entity: 'company', id: 3, fields: label('imp2:2') },
            { entity: 'company', id: 4, fields: { ORIGIN_ID: 'imp1:2' } },
            {
                entity: 'requisite',
                id: 20,
                fields: { ORIGINATOR_ID: 'april-import', XML_ID: 'imp1:2' },
            },
        );
        const bitrix = new FakeBitrix(memory.handler);
        const sender = new ImportBatchSender(bitrix, 0);
        const progress: [number, number][] = [];
        const result = await new ImportRollbackSession(
            'imp1',
            sender,
            new ImportOriginLookup(sender, 50),
            50,
            {
                afterBatch: (done, total) => {
                    progress.push([done, total]);
                    return Promise.resolve(true);
                },
            },
        ).run([company(2, [2, 3])]);

        expect(result).toEqual({
            contactsDeleted: 2,
            companiesDeleted: 2,
            requisitesDeleted: 1,
            errors: [],
        });
        const deletes = bitrix.batches
            .flat()
            .filter(c => c.method.endsWith('.delete'));
        expect(deletes.map(c => c.method)).toEqual([
            'crm.contact.delete',
            'crm.contact.delete',
            'crm.company.delete',
            'crm.company.delete',
            'crm.requisite.delete',
        ]);
        expect(memory.rows.map(r => r.id).sort()).toEqual([3, 4]);
        expect(progress.at(-1)?.[0]).toBe(5);
    });

    it('место потеряно — откат останавливается с понятной ошибкой', async () => {
        const memory = crmMemory();
        memory.rows.push({
            entity: 'contact',
            id: 10,
            fields: { ORIGINATOR_ID: 'april-import', ORIGIN_ID: 'imp1:2' },
        });
        const sender = new ImportBatchSender(new FakeBitrix(memory.handler), 0);
        await expect(
            new ImportRollbackSession(
                'imp1',
                sender,
                new ImportOriginLookup(sender, 50),
                50,
                {
                    afterBatch: () => Promise.resolve(false),
                },
            ).run([company(2, [2])]),
        ).rejects.toThrow('потеряно');
    });
});
