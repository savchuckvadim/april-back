import { Injectable } from '@nestjs/common';
import { DELETION_TARGET } from '../deletion.types';
import { splitLinkedRows, SplitItems } from '../lib/deletion-items.util';
import { domainSpellings } from '../lib/domain-spellings.util';
import { toLinkedTables } from '../lib/linked-rows.sql';
import {
    CLIENT_TABLE_RULES,
    PORTAL_TABLE_RULES,
} from '../lib/linked-tables.registry';
import { LinkedRowsRepository } from '../repositories/linked-rows.repository';

/** Что в базе относится к порталу или клиенту и можно ли это потерять. */
@Injectable()
export class LinkedRowsService {
    constructor(private readonly rows: LinkedRowsRepository) {}

    async ofPortal(id: number, domain: string | null): Promise<SplitItems> {
        const [byKey, byName] = await Promise.all([
            this.rows.foreignKeyColumns(DELETION_TARGET.PORTAL),
            this.rows.portalColumnsByName(),
        ]);
        const found = await this.rows.count(
            toLinkedTables([...byKey, ...byName]),
            id,
            domainSpellings(domain),
        );
        return splitLinkedRows(found, PORTAL_TABLE_RULES);
    }

    async ofClient(id: number): Promise<SplitItems> {
        const columns = await this.rows.foreignKeyColumns(
            DELETION_TARGET.CLIENT,
        );
        const found = await this.rows.count(toLinkedTables(columns), id, []);
        return splitLinkedRows(found, CLIENT_TABLE_RULES);
    }
}
