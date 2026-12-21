import type { PortalSessionRequest } from '@lib/auth';

/**
 * Автор записи журнала планов по дням (`created_by` будущей нормы):
 * requesterUserId старой ручки, только если он совпал с пользователем
 * сессии портала (`request.user` — guard кладёт его лишь при совпадении);
 * иначе (поля нет, ключа нет, режим report с чужим id) — null. Чистая
 * функция.
 */
export function planJournalAuthor(
    requesterUserId: string | undefined,
    request: Pick<PortalSessionRequest, 'user'>,
): number | null {
    if (requesterUserId === undefined) return null;
    return request.user?.bitrixUserId === requesterUserId
        ? Number(requesterUserId)
        : null;
}
