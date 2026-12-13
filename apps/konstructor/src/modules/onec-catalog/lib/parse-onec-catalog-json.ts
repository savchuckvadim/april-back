import { ParsedCatalogItem } from '../type/onec-catalog.type';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const text = (value: unknown): string | null => {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return String(value);
    }
    if (typeof value !== 'string') {
        return null;
    }
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
};

/** Итог разбора выгрузки. */
export interface ParsedCatalogs {
    /** Записи по справочникам в порядке выгрузки. */
    readonly catalogs: ReadonlyMap<string, ParsedCatalogItem[]>;
    /** Пропущенные записи: без имени, с повтором ключа, справочник не массив. */
    readonly skipped: readonly string[];
}

/**
 * Разбор JSON-выгрузки справочников 1С (формат ai/accountant/0412).
 * BOM срезается. Ключ записи — guid, у перечислений без guid — имя. Запись
 * без имени или с повтором ключа в своём справочнике пропускается.
 *
 * @throws Error выгрузка не JSON или не объект
 */
export const parseOnecCatalogJson = (
    input: Buffer | string,
): ParsedCatalogs => {
    const raw = (typeof input === 'string' ? input : input.toString('utf8'))
        .replace(/^\uFEFF/, '')
        .trim();
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch (error) {
        throw new Error(
            `Файл не похож на JSON: ${error instanceof Error ? error.message : String(error)}`,
        );
    }
    if (!isRecord(parsed)) {
        throw new Error(
            'Ожидался объект «справочник → записи», как в выгрузке бухгалтера',
        );
    }

    const catalogs = new Map<string, ParsedCatalogItem[]>();
    const skipped: string[] = [];
    for (const [catalog, value] of Object.entries(parsed)) {
        if (!Array.isArray(value)) {
            skipped.push(`${catalog}: не список записей`);
            continue;
        }
        const items: ParsedCatalogItem[] = [];
        const keys = new Set<string>();
        value.forEach((entry, position) => {
            if (!isRecord(entry)) {
                skipped.push(`${catalog} #${position + 1}: не объект`);
                return;
            }
            const name = text(entry.name);
            if (!name) {
                skipped.push(`${catalog} #${position + 1}: нет имени`);
                return;
            }
            const guidText = text(entry.guid);
            const guid =
                guidText && GUID.test(guidText) ? guidText.toLowerCase() : null;
            // колонка ключа на 64 знака: имена перечислений короче
            const itemKey = guid ?? name.slice(0, 64);
            if (keys.has(itemKey)) {
                skipped.push(
                    `${catalog} #${position + 1}: повтор ключа ${itemKey}`,
                );
                return;
            }
            keys.add(itemKey);
            items.push({
                catalog,
                itemKey,
                guid,
                code: text(entry.code),
                name,
                synonym: text(entry.synonym),
                isFolder: entry.isFolder === true,
                inn: text(entry.inn),
                kpp: text(entry.kpp),
                position,
                data: entry,
            });
        });
        catalogs.set(catalog, items);
    }
    return { catalogs, skipped };
};
