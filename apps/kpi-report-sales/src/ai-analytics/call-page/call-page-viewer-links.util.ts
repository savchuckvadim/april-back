import type { CallPageLeadService, CallPageLinkService } from '@lib/call-lib';
import { isLeaderViewer } from '../call-view/call-view.util';
import type { RequesterAccess } from '../domain/access/perimeter.util';

/** Кто выпускает адреса страниц разбора: обычные ссылки и личные ключи. */
export interface CallPageLinkIssuers {
    links: Pick<CallPageLinkService, 'urlsFor'>;
    leads: Pick<CallPageLeadService, 'urlsFor'>;
}

/** Кто смотрит список: id пользователя (null — не число) и его права. */
export interface CallPageLinkViewer {
    requesterId: string | null;
    access: Pick<RequesterAccess, 'role' | 'isSuperUser'>;
}

/**
 * Адреса страниц разбора для зрителя списка. Руководителю и
 * суперпользователю — личные ссылки (7 дней): по ним он оставляет отзыв и
 * получает рекомендации при виде разбора «только руководителям». Права на
 * отзыв и роль перепроверяются при открытии, роль в ключе — только
 * подпись. Остальным и при нечисловом id — обычные ссылки. Номера должны
 * быть уже отобраны по периметру зрителя.
 */
export function viewerCallPageUrls(
    issuers: CallPageLinkIssuers,
    domain: string,
    transcriptionIds: readonly string[],
    viewer: CallPageLinkViewer,
): Promise<Map<string, string>> {
    if (viewer.requesterId === null || !isLeaderViewer(viewer.access)) {
        return issuers.links.urlsFor(domain, transcriptionIds);
    }
    return issuers.leads.urlsFor(domain, transcriptionIds, {
        userId: viewer.requesterId,
        role: viewer.access.isSuperUser === true ? 'superuser' : 'leader',
    });
}
