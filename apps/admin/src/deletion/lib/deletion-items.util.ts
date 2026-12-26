import { DeletionItem, LinkedRows } from '../deletion.types';
import { LinkedTableRule, LinkedTableRules } from './linked-tables.registry';

export interface SplitItems {
    blockers: DeletionItem[];
    removable: DeletionItem[];
}

/**
 * Найденные строки → что мешает и что исчезнет. Таблицы с одним названием
 * складываются в одну строку; незнакомая таблица мешает удалению.
 */
export function splitLinkedRows(
    rows: readonly LinkedRows[],
    rules: LinkedTableRules,
): SplitItems {
    const blockers = new Map<string, DeletionItem>();
    const removable = new Map<string, DeletionItem>();
    for (const { table, count, more } of rows) {
        if (count === 0) continue;
        const rule = ruleOf(rules, table);
        const items = rule.removable ? removable : blockers;
        const item = items.get(rule.title);
        items.set(rule.title, {
            title: rule.title,
            count: (item?.count ?? 0) + count,
            more: more || (item?.more ?? false),
            hint: rule.hint ?? null,
        });
    }
    return {
        blockers: [...blockers.values()],
        removable: [...removable.values()],
    };
}

function ruleOf(rules: LinkedTableRules, table: string): LinkedTableRule {
    return Object.prototype.hasOwnProperty.call(rules, table)
        ? rules[table]
        : { title: `Таблица «${table}»` };
}

/** «Счета — 3, Поставщики — больше 1000» — для отказа и журнала. */
export function deletionItemsText(items: readonly DeletionItem[]): string {
    return items
        .map(
            ({ title, count, more }) =>
                `${title} — ${more ? `больше ${count}` : count}`,
        )
        .join(', ');
}
