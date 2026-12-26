import type { IssuedLink } from '../../session/issued-link';

/** Что владелец сделает по ссылке: задаст пароль или подтвердит почту. */
export const OWNER_LINK_KINDS = ['password', 'confirm'] as const;
export type OwnerLinkKind = (typeof OWNER_LINK_KINDS)[number];

/** Ссылка владельцу и судьба письма с ней. */
export interface StartedOwnerLink {
    kind: OwnerLinkKind;
    url: string;
    /** До какого времени действует (ISO). */
    expiresAt: string;
    /** false — письмо не ушло: ссылку передают вручную. */
    emailSent: boolean;
}

/** Владелец кабинета в ответе «Начать подключение». */
export interface StartedConnectionOwner {
    /** ID членства (portal_users.id). */
    membershipId: string;
    name: string;
    email: string;
    /** Назначен этим вызовом; false — владельцем уже был он. */
    created: boolean;
    emailVerified: boolean;
    /** null — подтверждать нечего или владелец уже был. */
    link: StartedOwnerLink | null;
}

export function toOwnerLink(
    kind: OwnerLinkKind,
    link: IssuedLink,
): StartedOwnerLink {
    return {
        kind,
        url: link.url,
        expiresAt: link.expiresAt.toISOString(),
        emailSent: link.emailSent,
    };
}
