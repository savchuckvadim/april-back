import { createdId } from '@lib/data-import';
import {
    APRIL_IMPORT_ORIGIN,
    APRIL_IMPORT_ORIGIN_FIELDS,
    parseImportOrigin,
} from '@lib/portal-lib/pbx-duplicate/bulk/import-origin.const';
import { ImportBatchCommand, ImportBatchSender } from './import-batch.sender';

/** Где искать по метке загрузки. */
export type ImportOriginEntity = 'company' | 'contact' | 'requisite';

const LIST_METHOD: Record<ImportOriginEntity, string> = {
    company: 'crm.company.list',
    contact: 'crm.contact.list',
    requisite: 'crm.requisite.list',
};

/** У реквизита метка строки — в XML_ID (ORIGIN_ID у реквизита нет). */
const ORIGIN_FIELD: Record<ImportOriginEntity, string> = {
    company: APRIL_IMPORT_ORIGIN_FIELDS.originId,
    contact: APRIL_IMPORT_ORIGIN_FIELDS.originId,
    requisite: 'XML_ID',
};

/**
 * Значений в одном фильтре: меньше страницы (50) с запасом — у одной метки
 * может оказаться дубль (повтор пачки после таймаута на стороне ядра).
 */
export const ORIGIN_LOOKUP_CHUNK = 25;

/** Сущность с нашей меткой: ID и метка строки. */
export interface ImportOriginHit {
    id: number;
    originId: string;
}

/**
 * Поиск созданного загрузкой по метке: `ORIGINATOR_ID = april-import` и
 * ORIGIN_ID (у реквизита — XML_ID) списком (проверено на garant 11.12.2026:
 * фильтр массивом и по ORIGINATOR_ID Битрикс понимает). Каждая найденная
 * строка дополнительно сверяется с importId — удалять и «узнавать» можно
 * только своё. Не @Injectable: работает через отправитель своего домена.
 */
export class ImportOriginLookup {
    constructor(
        private readonly sender: ImportBatchSender,
        private readonly batchSize: number,
    ) {}

    async find(
        entity: ImportOriginEntity,
        importId: string,
        originIds: readonly string[],
    ): Promise<ImportOriginHit[]> {
        const unique = [...new Set(originIds)];
        if (!unique.length) return [];
        const field = ORIGIN_FIELD[entity];
        const commands: ImportBatchCommand[] = [];
        for (let i = 0; i < unique.length; i += ORIGIN_LOOKUP_CHUNK) {
            commands.push({
                cmd: `o${commands.length}`,
                method: LIST_METHOD[entity],
                params: {
                    filter: {
                        [APRIL_IMPORT_ORIGIN_FIELDS.originatorId]:
                            APRIL_IMPORT_ORIGIN.originatorId,
                        [field]: unique.slice(i, i + ORIGIN_LOOKUP_CHUNK),
                    },
                    select: [
                        'ID',
                        APRIL_IMPORT_ORIGIN_FIELDS.originatorId,
                        field,
                    ],
                    start: -1,
                },
            });
        }
        const answers = await this.sender.sendAll(commands, this.batchSize);
        const failed = [...answers.errors.values()];
        if (failed.length) {
            throw new Error(`Поиск по метке загрузки не удался: ${failed[0]}`);
        }
        const hits: ImportOriginHit[] = [];
        for (const value of answers.results.values()) {
            for (const row of Array.isArray(value) ? value : []) {
                const hit = this.ourHit(
                    row as Record<string, unknown>,
                    field,
                    importId,
                );
                if (hit) hits.push(hit);
            }
        }
        return hits;
    }

    private ourHit(
        row: Record<string, unknown>,
        field: string,
        importId: string,
    ): ImportOriginHit | null {
        const id = createdId(row.ID);
        const originId = row[field];
        if (!id || typeof originId !== 'string') return null;
        const owner = parseImportOrigin(
            row[APRIL_IMPORT_ORIGIN_FIELDS.originatorId],
            originId,
        );
        return owner === importId ? { id, originId } : null;
    }
}
