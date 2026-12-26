import type { PortalUser, User } from 'generated/prisma';
import { type AuthUser, Role } from '@lib/auth';
import type {
    PortalRegistrationService,
    RegisteredPortal,
} from '@lib/portal-lib/store/registration';
import { CabinetAccessService } from '../../../access/cabinet-access.service';
import type { CabinetVendorNotifier } from '../../../infrastructure/cabinet-vendor-notifier';
import { PasswordHasher } from '../../../infrastructure/password-hasher';
import { CabinetAccountProvisioner } from '../../../members/cabinet-account-provisioner';
import { CabinetInviteService } from '../../../members/cabinet-invite.service';
import { CabinetMembershipService } from '../../../members/cabinet-membership.service';
import {
    type CabinetMembershipRepository,
    type MembershipWithUser,
    roleOnRepeatedAdd,
    type UpsertMembershipInput,
} from '../../../persistence/cabinet-membership.repository';
import type { CabinetPortalRepository } from '../../../persistence/cabinet-portal.repository';
import {
    type CabinetUserRepository,
    type CreateCabinetUserInput,
    normalizeEmail,
} from '../../../persistence/cabinet-user.repository';
import type { CabinetEmailConfirmService } from '../../../session/cabinet-email-confirm.service';
import type { CabinetPasswordService } from '../../../session/cabinet-password.service';
import type { IssuedLink } from '../../../session/issued-link';
import { CabinetConnectionOwnerService } from '../cabinet-connection-owner.service';
import {
    CabinetConnectionStartService,
    type StartConnectionInput,
} from '../cabinet-connection-start.service';
import {
    account,
    type ClientRow,
    inputOf,
    membership,
    type PortalRow,
    portalRow,
} from './connection-rows.fixture';

const ADMIN: AuthUser = {
    sub: 'admin',
    login: 'admin',
    role: Role.SUPER_USER,
};

const linkTo = (path: string): IssuedLink => ({
    url: `https://site.test/auth/${path}/token`,
    expiresAt: new Date('2027-01-02T09:00:00Z'),
    emailSent: false,
});
export const PASSWORD_LINK = linkTo('set-password');
export const CONFIRM_LINK = linkTo('confirm-email');

export interface WorldRows {
    clients?: readonly ClientRow[];
    portals?: readonly PortalRow[];
    users?: readonly User[];
    members?: readonly PortalUser[];
}

const copyOf = <Row extends object>(rows: readonly Row[] = []): Row[] =>
    rows.map(row => ({ ...row }));

/**
 * «Начать подключение» на базе в памяти: сервисы подключения, участников и
 * учёток — настоящие, повторный вызов видит то, что записал первый.
 * Подменены хранилища и выпуск ссылок; всё, что меняет базу, — в `writes`.
 * Новые строки получают номера с 100 по порядку.
 */
export function connectionWorld(rows: WorldRows = {}) {
    const db = {
        clients: copyOf(rows.clients),
        portals: copyOf(rows.portals),
        users: copyOf(rows.users),
        members: copyOf(rows.members),
    };
    let nextId = 100n;

    const clientOf = (id: bigint | null) =>
        db.clients.find(row => row.id === id) ?? null;
    const portalOf = (id: bigint) =>
        db.portals.find(row => row.id === id) ?? null;
    const userOf = (id: bigint): User => {
        const user = db.users.find(row => row.id === id);
        if (!user) throw new Error(`Нет учётки ${id}`);
        return user;
    };
    const withUser = (row: PortalUser): MembershipWithUser => ({
        ...row,
        user: userOf(row.userId),
    });

    const writes = {
        createClient: jest.fn((row: Omit<ClientRow, 'id'>) => {
            const client = { id: nextId++, ...row };
            db.clients.push(client);
            return Promise.resolve(client);
        }),
        attachClient: jest.fn((portalId: bigint, clientId: bigint) => {
            const portal = portalOf(portalId);
            if (portal) portal.client_id = clientId;
            return Promise.resolve(portal);
        }),
        createPortal: jest.fn((row: { domain: string; clientId: bigint }) => {
            const portal = portalRow({
                id: nextId++,
                domain: row.domain,
                client_id: row.clientId,
            });
            db.portals.push(portal);
            return Promise.resolve(portal);
        }),
        createUser: jest.fn((input: CreateCabinetUserInput) => {
            const user = account(nextId++, {
                name: input.firstName,
                surname: input.lastName,
                email: normalizeEmail(input.email),
                client_id: input.clientId,
            });
            db.users.push(user);
            return Promise.resolve(user);
        }),
        setUserClient: jest.fn((userId: bigint, clientId: bigint) => {
            const user = userOf(userId);
            user.client_id = clientId;
            return Promise.resolve(user);
        }),
        upsertMember: jest.fn((input: UpsertMembershipInput) => {
            const existing = db.members.find(
                row =>
                    row.portalId === input.portalId &&
                    row.userId === input.userId,
            );
            if (!existing) {
                const created = membership(input.userId, {
                    portalId: input.portalId,
                    role: input.role ?? 'member',
                    bitrixUserId: input.bitrixUserId ?? null,
                });
                db.members.push(created);
                return Promise.resolve(created);
            }
            existing.role = roleOnRepeatedAdd(existing, input.role);
            existing.revokedAt = null;
            if (input.bitrixUserId) existing.bitrixUserId = input.bitrixUserId;
            return Promise.resolve(existing);
        }),
        transferOwnership: jest.fn((portalId: bigint, id: string) => {
            for (const row of db.members) {
                if (row.portalId !== portalId || row.revokedAt) continue;
                if (row.role === 'owner') row.role = 'member';
                if (row.id === id) row.role = 'owner';
            }
            return Promise.resolve();
        }),
        issuePasswordLink: jest.fn(() => Promise.resolve(PASSWORD_LINK)),
        issueConfirmLink: jest.fn(() => Promise.resolve(CONFIRM_LINK)),
    };

    const portals = {
        findById: (id: bigint) => Promise.resolve(portalOf(id)),
        findClient: (id: bigint) => Promise.resolve(clientOf(id)),
        findClientByEmail: (email: string) =>
            Promise.resolve(
                db.clients.find(row => row.email === email) ?? null,
            ),
        createClient: writes.createClient,
        attachClient: writes.attachClient,
    } as unknown as CabinetPortalRepository;
    const registration = {
        findByDomain: (domain: string): Promise<RegisteredPortal | null> => {
            const portal = db.portals.find(row => row.domain === domain);
            if (!portal) return Promise.resolve(null);
            const client = clientOf(portal.client_id);
            return Promise.resolve({
                id: portal.id,
                domain: portal.domain,
                clients: client && { id: client.id, name: client.name },
            });
        },
        create: writes.createPortal,
    } as unknown as PortalRegistrationService;
    const users = {
        findByEmail: (email: string) =>
            Promise.resolve(
                db.users.find(row => row.email === normalizeEmail(email)) ??
                    null,
            ),
        create: writes.createUser,
        setClient: writes.setUserClient,
    } as unknown as CabinetUserRepository;
    const memberships = {
        listByPortal: (portalId: bigint) =>
            Promise.resolve(
                db.members
                    .filter(row => row.portalId === portalId)
                    .map(withUser),
            ),
        findById: (id: string) => {
            const row = db.members.find(item => item.id === id);
            return Promise.resolve(row ? withUser(row) : null);
        },
        countOwners: (portalId: bigint) =>
            Promise.resolve(
                db.members.filter(
                    row =>
                        row.portalId === portalId &&
                        row.role === 'owner' &&
                        !row.revokedAt,
                ).length,
            ),
        upsert: writes.upsertMember,
        transferOwnership: writes.transferOwnership,
    } as unknown as CabinetMembershipRepository;
    const passwords = {
        issueLink: writes.issuePasswordLink,
    } as unknown as CabinetPasswordService;
    const emailConfirm = {
        issueLink: writes.issueConfirmLink,
    } as unknown as CabinetEmailConfirmService;
    const notifier = {
        notify: jest.fn(),
    } as unknown as CabinetVendorNotifier;

    const hasher = new PasswordHasher();
    const accounts = new CabinetAccountProvisioner(users);
    const members = new CabinetMembershipService(
        memberships,
        accounts,
        hasher,
        notifier,
    );
    const owners = new CabinetConnectionOwnerService(
        new CabinetAccessService(portals, memberships, users),
        memberships,
        accounts,
        members,
        new CabinetInviteService(members, passwords, hasher),
        emailConfirm,
    );
    const service = new CabinetConnectionStartService(
        portals,
        registration,
        owners,
    );

    return {
        db,
        writes,
        start: (patch: Partial<StartConnectionInput> = {}) =>
            service.start(inputOf(patch), ADMIN),
        /** Отказ — до первой записи: база не тронута, ссылок нет. */
        expectNothingWritten: () => {
            for (const [name, write] of Object.entries(writes)) {
                expect([name, write.mock.calls.length]).toEqual([name, 0]);
            }
        },
    };
}
