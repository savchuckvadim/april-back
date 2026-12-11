import { buildImportOriginId } from '@lib/portal-lib/pbx-duplicate/bulk/import-origin.const';
import { companyOriginId, ImportCompanyDraft } from '@lib/data-import';
import { ImportBatchSender } from './import-batch.sender';
import { ImportOriginEntity, ImportOriginLookup } from './import-origin.lookup';

/** Итог отката по сущностям. */
export interface ImportRollbackResult {
    contactsDeleted: number;
    companiesDeleted: number;
    requisitesDeleted: number;
    errors: string[];
}

export interface ImportRollbackHooks {
    /** После каждой пачки удаления; false — остановиться (место потеряно). */
    afterBatch(done: number, total: number): Promise<boolean>;
}

const DELETE_METHOD: Record<ImportOriginEntity, string> = {
    contact: 'crm.contact.delete',
    company: 'crm.company.delete',
    requisite: 'crm.requisite.delete',
};

/**
 * Откат загрузки: находит по метке (ORIGINATOR_ID = april-import, ORIGIN_ID
 * этой загрузки; у реквизита — XML_ID) и удаляет контакты, затем компании,
 * затем оставшиеся реквизиты. Удаляется ТОЛЬКО то, что прошло сверку метки
 * с importId (ImportOriginLookup): дописанные существующие компании метки
 * не имеют и не трогаются. Не @Injectable.
 */
export class ImportRollbackSession {
    private done = 0;

    constructor(
        private readonly importId: string,
        private readonly sender: ImportBatchSender,
        private readonly lookup: ImportOriginLookup,
        private readonly batchSize: number,
        private readonly hooks: ImportRollbackHooks,
    ) {}

    async run(
        companies: readonly ImportCompanyDraft[],
    ): Promise<ImportRollbackResult> {
        const companyOrigins = companies.map(c =>
            companyOriginId(this.importId, c),
        );
        const contactOrigins = companies.flatMap(c =>
            c.contacts.map(contact =>
                buildImportOriginId(this.importId, contact.rowNumbers[0]),
            ),
        );
        const contacts = await this.lookup.find(
            'contact',
            this.importId,
            contactOrigins,
        );
        const found = await this.lookup.find(
            'company',
            this.importId,
            companyOrigins,
        );
        const total = contacts.length + found.length;
        const result: ImportRollbackResult = {
            contactsDeleted: 0,
            companiesDeleted: 0,
            requisitesDeleted: 0,
            errors: [],
        };
        result.contactsDeleted = await this.remove(
            'contact',
            contacts.map(h => h.id),
            total,
            result.errors,
        );
        result.companiesDeleted = await this.remove(
            'company',
            found.map(h => h.id),
            total,
            result.errors,
        );
        // Реквизиты удаляются вместе с компанией; оставшиеся (компания не
        // создалась, удалена руками раньше) добираем по метке.
        const requisites = await this.lookup.find(
            'requisite',
            this.importId,
            companyOrigins,
        );
        result.requisitesDeleted = await this.remove(
            'requisite',
            requisites.map(h => h.id),
            total + requisites.length,
            result.errors,
        );
        return result;
    }

    private async remove(
        entity: ImportOriginEntity,
        ids: readonly number[],
        total: number,
        errors: string[],
    ): Promise<number> {
        let deleted = 0;
        const unique = [...new Set(ids)];
        for (let i = 0; i < unique.length; i += this.batchSize) {
            const chunk = unique.slice(i, i + this.batchSize);
            const answers = await this.sender.send(
                chunk.map(id => ({
                    cmd: `d${id}`,
                    method: DELETE_METHOD[entity],
                    params: { id },
                })),
            );
            for (const id of chunk) {
                const error = answers.errors.get(`d${id}`);
                if (error) errors.push(`${entity} ${id}: ${error}`);
                else deleted += 1;
            }
            this.done += chunk.length;
            if (!(await this.hooks.afterBatch(this.done, total))) {
                throw new Error(
                    'Место отката в очереди потеряно — запустите откат ещё раз',
                );
            }
        }
        return deleted;
    }
}
