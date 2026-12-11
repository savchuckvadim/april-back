import {
    companyOriginId,
    IMPORT_COMPANY_ACTION,
    ImportCompanyCreated,
    ImportCompanyDraft,
    ImportCompanyPlan,
} from '@lib/data-import';
import { buildImportOriginId } from '@lib/portal-lib/pbx-duplicate/bulk/import-origin.const';
import { ImportOriginHit, ImportOriginLookup } from './import-origin.lookup';

export interface ImportRecoveryItem {
    plan: ImportCompanyPlan;
    company: ImportCompanyDraft;
}

/** Метка → ID; дубль метки (повтор ядра) — меньший ID, он создан первым. */
const firstByOrigin = (
    hits: readonly ImportOriginHit[],
): Map<string, number> => {
    const result = new Map<string, number>();
    for (const hit of hits) {
        const current = result.get(hit.originId);
        if (!current || hit.id < current) result.set(hit.originId, hit.id);
    }
    return result;
};

/**
 * Что из компаний пачки уже есть в Битриксе — по метке загрузки. Нужна,
 * когда пачка не дошла (обрыв, таймаут) или процесс упал посреди пачки:
 * Битрикс мог её выполнить, и слепой повтор задвоил бы компании и
 * контакты. Не @Injectable.
 */
export class ImportRecovery {
    constructor(
        private readonly lookup: ImportOriginLookup,
        private readonly importId: string,
    ) {}

    async find(
        items: readonly ImportRecoveryItem[],
    ): Promise<Map<string, ImportCompanyCreated>> {
        const active = items.filter(
            item => item.plan.action !== IMPORT_COMPANY_ACTION.skip,
        );
        const creating = active.filter(
            item => item.plan.action === IMPORT_COMPANY_ACTION.create,
        );
        const companyOrigins = creating.map(item =>
            companyOriginId(this.importId, item.company),
        );
        const contactOrigin = (row: number) =>
            buildImportOriginId(this.importId, row);
        // Строго по очереди: инстанс Битрикса общий на домен, параллельные
        // пачки перемешали бы очередь команд.
        const companies = firstByOrigin(
            await this.lookup.find('company', this.importId, companyOrigins),
        );
        const requisites = firstByOrigin(
            await this.lookup.find('requisite', this.importId, companyOrigins),
        );
        const contacts = firstByOrigin(
            await this.lookup.find(
                'contact',
                this.importId,
                active.flatMap(item =>
                    item.company.contacts.map(c =>
                        contactOrigin(c.rowNumbers[0]),
                    ),
                ),
            ),
        );

        const result = new Map<string, ImportCompanyCreated>();
        for (const { plan, company } of active) {
            const origin = companyOriginId(this.importId, company);
            const contactIds: Record<number, number> = {};
            for (const contact of company.contacts) {
                const row = contact.rowNumbers[0];
                const id = contacts.get(contactOrigin(row));
                if (id) contactIds[row] = id;
            }
            result.set(plan.groupKey, {
                companyId:
                    plan.action === IMPORT_COMPANY_ACTION.create
                        ? (companies.get(origin) ?? null)
                        : null,
                requisiteId: requisites.get(origin) ?? null,
                contactIds,
            });
        }
        return result;
    }
}
