import type { TelegramBinding, User } from 'generated/prisma';
import type { PortalEmployee } from '@lib/bx-department/lib/portal-employees.util';
import type { CabinetContext } from '../../../domain/cabinet-context';
import type { CabinetRole } from '../../../domain/cabinet.constants';
import type { MembershipWithUser } from '../../../persistence/cabinet-membership.repository';
import type { PeopleListMembers } from '../people-list-ids.util';
import { PEOPLE_LISTS, type PeopleListCode } from '../people-lists.registry';

export const PORTAL = {
    id: 12n,
    domain: 'company.bitrix24.ru',
    memberId: 'member-1',
    clientId: 5n,
    approvalStatus: null,
};

/** Администратор April на портале. */
export const PLATFORM: CabinetContext = {
    subject: { kind: 'platform', login: 'admin' },
    portal: PORTAL,
    level: 'platform',
    membership: null,
};

export const REVOKED_AT = new Date('2026-12-01T09:00:00Z');

export function employee(
    id: number,
    patch: Partial<PortalEmployee> = {},
): PortalEmployee {
    return {
        id,
        name: `Сотрудник ${id}`,
        position: null,
        departments: [],
        email: null,
        ...patch,
    };
}

export interface MemberPatch {
    role?: CabinetRole;
    bitrixUserId?: string | null;
    revokedAt?: Date | null;
    user?: Partial<User>;
}

/** Учётка портала: `m-<номер>`, пользователь с тем же номером. */
export function member(
    number: number,
    { user, ...row }: MemberPatch = {},
): MembershipWithUser {
    return {
        id: `m-${number}`,
        portalId: PORTAL.id,
        userId: BigInt(number),
        role: 'member',
        bitrixUserId: null,
        invitedBy: 'admin:admin',
        revokedAt: null,
        createdAt: new Date('2026-11-08T09:00:00Z'),
        updatedAt: null,
        ...row,
        user: {
            id: BigInt(number),
            name: 'Имя',
            surname: `Фамилия${number}`,
            email: `user${number}@company.ru`,
            password: '!unusable!x',
            email_verified_at: null,
            client_id: PORTAL.clientId,
            ...user,
        } as User,
    };
}

export function binding(
    id: string,
    patch: Partial<TelegramBinding>,
): TelegramBinding {
    return {
        id,
        portalId: PORTAL.id,
        userId: null,
        bitrixUserId: null,
        telegramUsername: null,
        displayName: null,
        revokedAt: null,
        ...patch,
    } as TelegramBinding;
}

export function lists(
    ids: Partial<Record<PeopleListCode, string[]>> = {},
): PeopleListMembers {
    return new Map(PEOPLE_LISTS.map(({ code }) => [code, ids[code] ?? []]));
}
