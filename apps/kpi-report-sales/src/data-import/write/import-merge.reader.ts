import {
    createdId,
    IMPORT_FIELD_ENTITY,
    IMPORT_FIELD_TARGET_ENTITY,
    ImportExistingCompany,
    ImportWriteFieldMap,
} from '@lib/data-import';
import { ImportBatchCommand, ImportBatchSender } from './import-batch.sender';

/** Компаний в одном crm.company.list по ID. */
const MERGE_READ_CHUNK = 50;

/** Штатные поля, которые дописывание заполняет, если пусто. */
const BASE_SELECT = ['ID', 'ASSIGNED_BY_ID', 'PHONE', 'EMAIL', 'COMMENTS'];

/**
 * Чтение компаний портала, в которые дописываем (merge): текущие значения
 * полей карты — дописывание заполняет пустые (сумма перезаписывается), и
 * ответственный — новые контакты идут ему. Поля контакта из карты в чтение
 * компаний не входят. Читается перед пачкой, а не на старте: за время
 * загрузки компанию могли поправить руками. Не @Injectable.
 */
export class ImportMergeReader {
    constructor(
        private readonly sender: ImportBatchSender,
        private readonly batchSize: number,
    ) {}

    async read(
        ids: readonly number[],
        map: ImportWriteFieldMap,
    ): Promise<Map<number, ImportExistingCompany>> {
        const unique = [...new Set(ids)];
        const result = new Map<number, ImportExistingCompany>();
        if (!unique.length) return result;
        const select = [
            ...BASE_SELECT,
            ...Object.values(map.fields)
                .filter(
                    field =>
                        IMPORT_FIELD_TARGET_ENTITY[field.target] ===
                        IMPORT_FIELD_ENTITY.company,
                )
                .map(field => field.fieldName),
        ];
        const commands: ImportBatchCommand[] = [];
        for (let i = 0; i < unique.length; i += MERGE_READ_CHUNK) {
            commands.push({
                cmd: `m${commands.length}`,
                method: 'crm.company.list',
                params: {
                    filter: { ID: unique.slice(i, i + MERGE_READ_CHUNK) },
                    select,
                    start: -1,
                },
            });
        }
        const answers = await this.sender.sendAll(commands, this.batchSize);
        const failed = [...answers.errors.values()];
        if (failed.length) {
            throw new Error(
                `Компании для дописывания не прочитаны: ${failed[0]}`,
            );
        }
        for (const value of answers.results.values()) {
            for (const raw of Array.isArray(value) ? value : []) {
                const row = raw as Record<string, unknown>;
                const id = createdId(row.ID);
                if (!id) continue;
                result.set(id, {
                    id,
                    assignedById: createdId(row.ASSIGNED_BY_ID),
                    values: row,
                });
            }
        }
        return result;
    }
}
