import type { Client, PortalUser, User } from 'generated/prisma';
import type { ConnectionOwnerInput } from '../cabinet-connection-owner.service';
import type { StartConnectionInput } from '../cabinet-connection-start.service';

export const DOMAIN = 'company.bitrix24.ru';
export const PORTAL_ID = 12n;
export const VERIFIED_AT = new Date('2026-12-20T09:00:00Z');
/** С таким паролем вход возможен. */
export const PASSWORD = '$2b$12$hash';

export type ClientRow = Pick<Client, 'id' | 'name' | 'email'>;

export interface PortalRow {
    id: bigint;
    domain: string;
    client_id: bigint | null;
    member_id: string | null;
    approval_status: string | null;
}

export const ROMASHKA: ClientRow = {
    id: 5n,
    name: 'ООО Ромашка',
    email: 'r@r.ru',
};
export const ALFA: ClientRow = { id: 6n, name: 'Альфа-Центр', email: null };

/** Портал с нужным доменом; по умолчанию — ещё без организации. */
export const portalRow = (patch: Partial<PortalRow> = {}): PortalRow => ({
    id: PORTAL_ID,
    domain: DOMAIN,
    client_id: null,
    member_id: null,
    approval_status: null,
    ...patch,
});

/** Учётка Анны; по умолчанию — без пароля, подтверждения и организации. */
export const account = (id: bigint, patch: Partial<User> = {}): User =>
    ({
        id,
        name: 'Анна',
        surname: 'Смирнова',
        email: 'anna@company.ru',
        password: '!unusable!x',
        email_verified_at: null,
        client_id: null,
        ...patch,
    }) as User;

/** Учётка портала {@link PORTAL_ID}; по умолчанию — действующий владелец. */
export const membership = (
    userId: bigint,
    patch: Partial<PortalUser> = {},
): PortalUser => ({
    id: `m-${userId}`,
    portalId: PORTAL_ID,
    userId,
    role: 'owner',
    bitrixUserId: null,
    invitedBy: 'admin:admin',
    revokedAt: null,
    createdAt: new Date('2026-12-01T09:00:00Z'),
    updatedAt: null,
    ...patch,
});

/** Форма «Начать подключение»: новая организация, без владельца. */
export const inputOf = (
    patch: Partial<StartConnectionInput> = {},
): StartConnectionInput => ({
    domain: DOMAIN,
    clientId: null,
    clientName: 'ООО Ромашка',
    clientEmail: null,
    owner: null,
    ...patch,
});

/** Владелец в форме — та же Анна, что и {@link account}. */
export const ownerOf = (
    patch: Partial<ConnectionOwnerInput> = {},
): ConnectionOwnerInput => ({
    email: 'anna@company.ru',
    firstName: 'Анна',
    lastName: 'Смирнова',
    ...patch,
});
