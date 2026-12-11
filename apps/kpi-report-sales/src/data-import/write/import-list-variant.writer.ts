import { ImportWriteFieldMap, listItemKey } from '@lib/data-import';
import { ImportWriteBitrix } from './import-batch.sender';

/** Итог добавления вариантов в список. */
export interface ImportListVariantResult {
    added: string[];
    warnings: string[];
}

interface UserFieldRow {
    ID?: string | number;
    LIST?: { ID?: string | number; VALUE?: string }[];
}

/**
 * «Название списка» в список портала: нет такого варианта — добавляем
 * (решение владельца 11.12.2026). Передаём ТОЛЬКО новые варианты: имеющиеся
 * Битрикс не трогает, удалить чужое так нельзя. Не получилось (права, лимит
 * вариантов) — значение пишется только строкой, в итог — предупреждение.
 * Карта дополняется ID новых вариантов. Не @Injectable.
 */
export class ImportListVariantWriter {
    constructor(private readonly bitrix: ImportWriteBitrix) {}

    async addMissing(
        map: ImportWriteFieldMap,
        values: readonly string[],
    ): Promise<ImportListVariantResult> {
        const field = map.fields.listNameList;
        if (!field || !values.length) return { added: [], warnings: [] };
        const failed = (reason: string): ImportListVariantResult => ({
            added: [],
            warnings: [
                `В список «Название списка» не добавлены варианты (${values.join(', ')}): ${reason}. Значения записаны только строкой.`,
            ],
        });
        try {
            const found = (await this.bitrix.api.call(
                'crm.company.userfield.list',
                { filter: { FIELD_NAME: field.fieldName } },
            )) as { result?: UserFieldRow[] };
            const id = Number(found?.result?.[0]?.ID);
            if (!(id > 0)) return failed('поле не найдено');
            await this.bitrix.api.call('crm.company.userfield.update', {
                id,
                fields: { LIST: values.map(value => ({ VALUE: value })) },
            });
            const after = (await this.bitrix.api.call(
                'crm.company.userfield.list',
                { filter: { FIELD_NAME: field.fieldName } },
            )) as { result?: UserFieldRow[] };
            const added: string[] = [];
            for (const item of after?.result?.[0]?.LIST ?? []) {
                const itemId = Number(item.ID);
                if (!item.VALUE || !(itemId > 0)) continue;
                const key = listItemKey(item.VALUE);
                if (!map.listNameItemIds[key]) added.push(item.VALUE);
                map.listNameItemIds[key] = itemId;
            }
            const missing = values.filter(
                v => !map.listNameItemIds[listItemKey(v)],
            );
            return missing.length
                ? { added, warnings: failed('Битрикс их не сохранил').warnings }
                : { added, warnings: [] };
        } catch (error) {
            return failed((error as Error).message);
        }
    }
}
