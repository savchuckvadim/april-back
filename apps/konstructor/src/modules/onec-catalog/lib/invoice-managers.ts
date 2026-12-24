import type { OnecMappableEntity } from '../repositories/onec-catalog.repository';

/** Строка журнала счетов, из которой собирается менеджер для 1С. */
export interface InvoiceManagerRow {
    /** Кто выставил счёт. */
    readonly userId: number | null;
    /** Менеджер из подписи счёта (ответственный сделки); у старых строк пусто. */
    readonly managerUserId: number | null;
    readonly snapshot: unknown;
    readonly createdAt: Date | null;
}

/** Имя менеджера из снимка счёта: снимок пишем сами, читаем осторожно. */
export const managerNameOf = (snapshot: unknown): string | null => {
    if (!snapshot || typeof snapshot !== 'object') return null;
    const manager = (snapshot as { manager?: unknown }).manager;
    if (!manager || typeof manager !== 'object') return null;
    const name = (manager as { name?: unknown }).name;
    return typeof name === 'string' && name.trim() ? name.trim() : null;
};

const managerIdOf = (row: InvoiceManagerRow): number | null => {
    const id = row.managerUserId ?? row.userId;
    return id && id > 0 ? id : null;
};

const timeOf = (row: InvoiceManagerRow): number =>
    row.createdAt ? row.createdAt.getTime() : 0;

/**
 * Менеджеры для страницы «Соответствия 1С» из строк журнала счетов.
 *
 * Менеджер счёта — тот, чьё имя в счёте (`managerUserId`): имя в снимке
 * принадлежит ему. У строк без него менеджером считается тот, кто выставил
 * счёт (`userId`), как раньше. По каждому id берётся самая свежая строка, её
 * имя из снимка идёт в подпись; свежие менеджеры первыми.
 */
export const invoiceManagers = (
    rows: readonly InvoiceManagerRow[],
): OnecMappableEntity[] => {
    const latest = new Map<number, InvoiceManagerRow>();
    for (const row of rows) {
        const id = managerIdOf(row);
        if (!id) continue;
        const known = latest.get(id);
        if (!known || timeOf(row) > timeOf(known)) latest.set(id, row);
    }
    return [...latest.entries()]
        .sort(([, left], [, right]) => timeOf(right) - timeOf(left))
        .map(([id, row]) => {
            const name = managerNameOf(row.snapshot);
            return {
                code: String(id),
                name: name ?? `Сотрудник ${id}`,
                // в 1С менеджеры записаны по имени: подсказка по первому слову
                names: name ? [name, name.split(/\s+/)[0]] : [],
                hint: `id ${id}`,
            };
        });
};
