import {
    CatalogImportSection,
    OnecCatalogItem,
    ParsedCatalogItem,
} from '../type/onec-catalog.type';

/** Что сделать со справочником при загрузке. */
export interface CatalogImportPlan {
    readonly section: CatalogImportSection;
    readonly create: readonly ParsedCatalogItem[];
    /** Существующий элемент и новые данные: изменилось имя, код, папка, ИНН или порядок. */
    readonly update: ReadonlyArray<{
        readonly id: string;
        readonly item: ParsedCatalogItem;
    }>;
    /** Был, а в выгрузке нет: получит removed_at. */
    readonly remove: readonly OnecCatalogItem[];
    /** Был удалён, снова в выгрузке. */
    readonly restore: ReadonlyArray<{
        readonly id: string;
        readonly item: ParsedCatalogItem;
    }>;
    /**
     * Исчез элемент, а в той же выгрузке есть новый с тем же кодом и именем:
     * guid поменялся, соответствия переезжают на новый ключ.
     */
    readonly moved: ReadonlyArray<{
        readonly fromKey: string;
        readonly toKey: string;
        readonly name: string;
    }>;
}

const sameData = (existing: OnecCatalogItem, item: ParsedCatalogItem) =>
    existing.name === item.name &&
    existing.code === item.code &&
    existing.synonym === item.synonym &&
    existing.isFolder === item.isFolder &&
    existing.inn === item.inn &&
    existing.kpp === item.kpp &&
    existing.position === item.position;

const codeName = (item: { code: string | null; name: string }) =>
    `${item.code ?? ''}\u0000${item.name}`;

/**
 * Сравнение выгрузки справочника с тем, что лежит в БД. Ничего не удаляет:
 * исчезнувшие помечаются, повторно появившиеся восстанавливаются. Элемент
 * с новым guid, но тем же кодом и именем, считается переездом исчезнувшего.
 */
export const planCatalogImport = (
    catalog: string,
    parsed: readonly ParsedCatalogItem[],
    existing: readonly OnecCatalogItem[],
): CatalogImportPlan => {
    const byKey = new Map(existing.map(item => [item.itemKey, item]));
    const incomingKeys = new Set(parsed.map(item => item.itemKey));

    const create: ParsedCatalogItem[] = [];
    const update: Array<{ id: string; item: ParsedCatalogItem }> = [];
    const restore: Array<{ id: string; item: ParsedCatalogItem }> = [];
    let unchanged = 0;

    for (const item of parsed) {
        const current = byKey.get(item.itemKey);
        if (!current) {
            create.push(item);
        } else if (current.removedAt) {
            restore.push({ id: current.id, item });
        } else if (!sameData(current, item)) {
            update.push({ id: current.id, item });
        } else {
            unchanged += 1;
        }
    }

    const remove = existing.filter(
        item => !item.removedAt && !incomingKeys.has(item.itemKey),
    );
    const createdByCodeName = new Map(
        create.map(item => [codeName(item), item]),
    );
    const moved = remove.flatMap(item => {
        const replacement = createdByCodeName.get(codeName(item));
        return replacement
            ? [
                  {
                      fromKey: item.itemKey,
                      toKey: replacement.itemKey,
                      name: item.name,
                  },
              ]
            : [];
    });

    return {
        section: {
            catalog,
            created: create.length,
            updated: update.length,
            removed: remove.length,
            restored: restore.length,
            unchanged,
        },
        create,
        update,
        remove,
        restore,
        moved,
    };
};
