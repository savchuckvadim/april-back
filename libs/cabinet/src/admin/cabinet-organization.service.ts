import {
    BadRequestException,
    ConflictException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import { Portal, User } from 'generated/prisma';
import { CabinetContext } from '../domain/cabinet-context';
import { PasswordHasher } from '../infrastructure/password-hasher';
import { isEmailVerified } from '../members/cabinet-member.view';
import { requirePortal } from '../members/cabinet-membership.service';
import {
    CabinetMembershipRepository,
    MembershipWithUser,
} from '../persistence/cabinet-membership.repository';
import {
    CabinetPortalRepository,
    toCabinetPortalRef,
} from '../persistence/cabinet-portal.repository';
import { CabinetTelegramBindingRepository } from '../persistence/cabinet-telegram-binding.repository';
import { CabinetUserRepository } from '../persistence/cabinet-user.repository';
import {
    CabinetAdminPortalCard,
    CabinetAdminService,
} from './cabinet-admin.service';
import { CabinetAppStatusService } from './cabinet-app-status.service';
import { normalizeClientEmail } from './client-email.util';
import {
    CabinetOrganizationOverview,
    CabinetOrganizationOwner,
    CabinetOrganizationPerson,
    CabinetOrganizationPortal,
    personName,
} from './cabinet-organization.view';

/** Новая организация с портала. */
export interface CreatePortalClientInput {
    name: string;
    /** Email организации — уникален на всю базу; пусто — без email. */
    email: string | null;
}

const isActiveMember = (row: MembershipWithUser): boolean =>
    row.revokedAt === null && row.role !== 'pending';

/**
 * Организация-клиент глазами админки April: завести её прямо с портала
 * (портал без клиента → «Создать организацию» → сразу привязан) и сводка
 * клиента — порталы с владельцем, участниками, Telegram и приложением,
 * люди и их порталы. Права проверяет контроллер (@Roles(SUPER_USER)).
 */
@Injectable()
export class CabinetOrganizationService {
    constructor(
        private readonly portals: CabinetPortalRepository,
        private readonly memberships: CabinetMembershipRepository,
        private readonly bindings: CabinetTelegramBindingRepository,
        private readonly hasher: PasswordHasher,
        private readonly appStatus: CabinetAppStatusService,
        private readonly admin: CabinetAdminService,
        private readonly users: CabinetUserRepository,
    ) {}

    async createForPortal(
        ctx: CabinetContext,
        input: CreatePortalClientInput,
    ): Promise<CabinetAdminPortalCard> {
        const portal = requirePortal(ctx);
        if (portal.clientId !== null) {
            throw new BadRequestException(
                'Портал уже привязан к организации — сначала отвяжите его',
            );
        }
        const name = input.name.trim();
        const email = normalizeClientEmail(input.email);
        if (email) {
            const taken = await this.portals.findClientByEmail(email);
            if (taken) {
                throw new ConflictException(
                    `Email ${email} уже у организации «${taken.name}» (#${taken.id}) — выберите её в списке`,
                );
            }
        }
        const client = await this.portals.createClient({ name, email });
        return this.admin.attachClient(ctx, Number(client.id));
    }

    async overview(clientId: number): Promise<CabinetOrganizationOverview> {
        const client = await this.portals.findClient(BigInt(clientId));
        if (!client) {
            throw new NotFoundException('Организация-клиент не найдена');
        }
        const [portals, accounts] = await Promise.all([
            this.portals.listByClient(client.id),
            this.users.listByClient(client.id),
        ]);
        const rows = await Promise.all(
            portals.map(portal => this.memberships.listByPortal(portal.id)),
        );
        const summaries = await Promise.all(
            portals.map((portal, index) =>
                this.portalSummary(portal, rows[index] ?? []),
            ),
        );
        return {
            clientId: Number(client.id),
            name: client.name,
            email: client.email,
            status: client.status,
            isActive: client.is_active !== false,
            portals: summaries,
            people: this.people(portals, rows, accounts),
        };
    }

    private async portalSummary(
        portal: Portal,
        rows: readonly MembershipWithUser[],
    ): Promise<CabinetOrganizationPortal> {
        const [telegram, app] = await Promise.all([
            this.bindings.listActiveByPortal(portal.id),
            this.appStatus.status(toCabinetPortalRef(portal)),
        ]);
        const owner = rows.find(
            row => row.role === 'owner' && row.revokedAt === null,
        );
        return {
            portalId: Number(portal.id),
            domain: portal.domain,
            approvalStatus: portal.approval_status,
            appInstalled: app.installed,
            bitrixAuthMode: app.bitrixAuthMode,
            owner: owner ? this.account(owner.user) : null,
            members: rows.filter(isActiveMember).length,
            pending: rows.filter(
                row => row.revokedAt === null && row.role === 'pending',
            ).length,
            telegram: telegram.length,
        };
    }

    /**
     * Люди организации: учётка и в каких порталах у неё доступ. Учётки без
     * доступа — в конце: их видно, иначе непонятно, что мешает удалению.
     */
    private people(
        portals: readonly Portal[],
        rows: readonly (readonly MembershipWithUser[])[],
        accounts: readonly User[],
    ): CabinetOrganizationPerson[] {
        const byUser = new Map<string, CabinetOrganizationPerson>();
        portals.forEach((portal, index) => {
            for (const row of (rows[index] ?? []).filter(isActiveMember)) {
                const key = String(row.userId);
                const person = byUser.get(key) ?? {
                    userId: Number(row.userId),
                    ...this.account(row.user),
                    portals: [],
                };
                person.portals.push({
                    portalId: Number(portal.id),
                    domain: portal.domain,
                    role: row.role,
                });
                byUser.set(key, person);
            }
        });
        for (const user of accounts) {
            const key = String(user.id);
            if (byUser.has(key)) continue;
            byUser.set(key, {
                userId: Number(user.id),
                ...this.account(user),
                portals: [],
            });
        }
        return [...byUser.values()];
    }

    private account(user: User): CabinetOrganizationOwner {
        return {
            name: personName(user),
            email: user.email,
            hasPassword: this.hasher.isUsable(user.password),
            emailVerified: isEmailVerified(user),
        };
    }
}
