import { parseUserIds } from '@lib/portal-lib/store/app-settings';
import type { PeopleListCode } from './people-lists.registry';

/** Кто в каком списке: код списка → ID пользователей Битрикса по порядку. */
export type PeopleListMembers = ReadonlyMap<PeopleListCode, readonly string[]>;

/** Сохранённое значение настройки → ID строками, как в `portal_users`. */
export function listIdsOf(value: unknown): string[] {
    return typeof value === 'string' ? parseUserIds(value).map(String) : [];
}

/**
 * Добавить или убрать один ID, остальных не трогая и порядок сохранив.
 * null — менять нечего (человек уже в списке или его там и не было).
 */
export function withListId(
    ids: readonly string[],
    bitrixUserId: string,
    included: boolean,
): string[] | null {
    if (ids.includes(bitrixUserId) === included) return null;
    return included
        ? [...ids, bitrixUserId]
        : ids.filter(id => id !== bitrixUserId);
}

/** Значение настройки: «1, 42»; пустой список — пустая строка. */
export function toListSetting(ids: readonly string[]): string {
    return ids.join(', ');
}

/** В каких списках человек — в порядке реестра. */
export function listsOfPerson(
    members: PeopleListMembers,
    bitrixUserId: string,
): PeopleListCode[] {
    return [...members]
        .filter(([, ids]) => ids.includes(bitrixUserId))
        .map(([code]) => code);
}
