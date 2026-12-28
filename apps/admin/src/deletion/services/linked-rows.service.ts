import { Injectable } from '@nestjs/common';
import { DELETION_TARGET } from '../deletion.types';
import { splitLinkedRows, SplitItems } from '../lib/deletion-items.util';
import { domainSpellings } from '../lib/domain-spellings.util';
import { toLinkedTables } from '../lib/linked-rows.sql';
import { splitClientAccounts } from '../lib/client-accounts.util';
import {
    CLIENT_ACCOUNTS_TABLE,
    CLIENT_TABLE_RULES,
    LinkedTableRules,
    PORTAL_TABLE_RULES,
} from '../lib/linked-tables.registry';
import { ClientAccountsRepository } from '../repositories/client-accounts.repository';
import { LinkedRowsRepository } from '../repositories/linked-rows.repository';

/** Что в базе относится к порталу или клиенту и можно ли это потерять. */
@Injectable()
export class LinkedRowsService {
    constructor(
        private readonly rows: LinkedRowsRepository,
        private readonly accounts: ClientAccountsRepository,
    ) {}

    async ofPortal(
        id: number,
        domain: string | null,
        rules: LinkedTableRules = PORTAL_TABLE_RULES,
    ): Promise<SplitItems> {
        const [byKey, byName] = await Promise.all([
            this.rows.foreignKeyColumns(DELETION_TARGET.PORTAL),
            this.rows.portalColumnsByName(),
        ]);
        const found = await this.rows.count(
            toLinkedTables([...byKey, ...byName]),
            id,
            domainSpellings(domain),
        );
        return splitLinkedRows(found, rules);
    }

    async ofClient(id: number): Promise<SplitItems> {
        const [columns, accounts] = await Promise.all([
            this.rows.foreignKeyColumns(DELETION_TARGET.CLIENT),
            this.accounts.listByClient(id),
        ]);
        const tables = toLinkedTables(columns).filter(
            ({ table }) => table !== CLIENT_ACCOUNTS_TABLE,
        );
        const found = await this.rows.count(tables, id, []);
        const rows = splitLinkedRows(found, CLIENT_TABLE_RULES);
        const people = splitClientAccounts(accounts);
        return {
            blockers: [...rows.blockers, ...people.blockers],
            removable: [...rows.removable, ...people.removable],
        };
    }
}
