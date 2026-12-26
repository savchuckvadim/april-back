import { ConflictException, Injectable } from '@nestjs/common';
import { isEmail } from 'class-validator';
import type { User } from 'generated/prisma';
import type { AuthUser } from '@lib/auth';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { CabinetAccessService } from '../../access/cabinet-access.service';
import { CabinetAccountProvisioner } from '../../members/cabinet-account-provisioner';
import { CabinetInviteService } from '../../members/cabinet-invite.service';
import { isEmailVerified } from '../../members/cabinet-member.view';
import { CabinetMembershipService } from '../../members/cabinet-membership.service';
import {
    CabinetMembershipRepository,
    MembershipWithUser,
} from '../../persistence/cabinet-membership.repository';
import { normalizeEmail } from '../../persistence/cabinet-user.repository';
import { CabinetEmailConfirmService } from '../../session/cabinet-email-confirm.service';
import { personName } from '../cabinet-organization.view';
import { assertPersonFree } from '../people/people-membership.util';
import {
    StartedConnectionOwner,
    StartedOwnerLink,
    toOwnerLink,
} from './connection-owner.view';

/** Человек клиента, который станет владельцем кабинета портала. */
export interface ConnectionOwnerInput {
    email: string;
    firstName: string;
    lastName: string;
    /** Его ID на портале Битрикс24, если известен. */
    bitrixUserId?: string;
}

/** Куда назначают владельца; null — портала или организации ещё нет. */
export interface ConnectionOwnerTarget {
    portalId: bigint | null;
    clientId: bigint | null;
}

/**
 * Владелец кабинета при подключении портала. `check` — все отказы по нему,
 * до первой записи в базу; `assign` — назначить, когда организация и портал
 * уже сохранены. Человека заводят и ссылку выпускают те же сервисы, что в
 * разделе «Сотрудники».
 */
@Injectable()
export class CabinetConnectionOwnerService {
    constructor(
        private readonly access: CabinetAccessService,
        private readonly memberships: CabinetMembershipRepository,
        private readonly accounts: CabinetAccountProvisioner,
        private readonly members: CabinetMembershipService,
        private readonly invites: CabinetInviteService,
        private readonly emailConfirm: CabinetEmailConfirmService,
    ) {}

    /**
     * Можно ли сделать человека владельцем. Только чтение.
     *
     * @throws UserInputException — почта или имя не годятся; сотрудник
     *   Битрикс24 связан с другой учёткой портала
     * @throws ConflictException — владелец уже другой; учётка с этой почтой
     *   принадлежит другой организации
     */
    async check(
        input: ConnectionOwnerInput,
        target: ConnectionOwnerTarget,
    ): Promise<void> {
        const person = toPerson(input);
        const rows =
            target.portalId === null
                ? []
                : await this.memberships.listByPortal(target.portalId);
        const current = sameOwner(rows, person.email);
        await this.accounts.assertAvailable(person.email, target.clientId);
        if (!current) assertPersonFree(rows, person);
    }

    /** Назначить владельца; он уже владелец — ничего не меняется. */
    async assign(
        user: AuthUser,
        portalId: bigint,
        input: ConnectionOwnerInput,
    ): Promise<StartedConnectionOwner> {
        const person = toPerson(input);
        const current = sameOwner(
            await this.memberships.listByPortal(portalId),
            person.email,
        );
        if (current) {
            return {
                membershipId: current.id,
                name: personName(current.user),
                email: person.email,
                created: false,
                emailVerified: isEmailVerified(current.user),
                link: null,
            };
        }
        const { member, user: account } = await this.members.add(
            await this.access.resolve(user, portalId),
            { ...person, makeOwner: true },
        );
        return {
            membershipId: member.id,
            name: personName(account),
            email: person.email,
            created: true,
            emailVerified: member.emailVerified,
            link: await this.issueLink(account),
        };
    }

    /** Без пароля — ссылка задать его, с паролем — подтвердить почту. */
    private async issueLink(account: User): Promise<StartedOwnerLink | null> {
        const password = await this.invites.passwordLinkFor(account);
        if (password) return toOwnerLink('password', password);
        if (isEmailVerified(account)) return null;
        return toOwnerLink(
            'confirm',
            await this.emailConfirm.issueLink(account),
        );
    }
}

/** Владелец из формы — так, как он будет храниться. */
function toPerson(input: ConnectionOwnerInput): ConnectionOwnerInput {
    const person = {
        email: normalizeEmail(input.email),
        firstName: input.firstName.trim(),
        lastName: input.lastName.trim(),
        bitrixUserId: input.bitrixUserId,
    };
    if (!isEmail(person.email)) {
        throw new UserInputException('Укажите корректный email владельца');
    }
    if (!person.firstName || !person.lastName) {
        throw new UserInputException('Укажите имя и фамилию владельца');
    }
    return person;
}

/** Действующий владелец портала, если это тот же человек; null — нет. */
function sameOwner(
    rows: readonly MembershipWithUser[],
    email: string,
): MembershipWithUser | null {
    const owner = rows.find(
        row => row.role === 'owner' && row.revokedAt === null,
    );
    if (!owner) return null;
    if (normalizeEmail(owner.user.email ?? '') === email) return owner;
    throw new ConflictException(
        `У портала уже есть владелец — ${personName(owner.user)}. Передать права можно в шаге «Владелец»`,
    );
}
