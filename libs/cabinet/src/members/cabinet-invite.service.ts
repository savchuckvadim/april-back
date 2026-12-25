import { Injectable } from '@nestjs/common';
import { User } from 'generated/prisma';
import { CabinetContext } from '../domain/cabinet-context';
import { PasswordHasher } from '../infrastructure/password-hasher';
import {
    CabinetPasswordService,
    IssuedPasswordLink,
} from '../session/cabinet-password.service';
import {
    AddMemberInput,
    CabinetMembershipService,
} from './cabinet-membership.service';
import { CabinetMemberView } from './cabinet-member.view';

export interface InviteResult {
    member: CabinetMemberView;
    /** Ссылка установки пароля; null — пароль у учётки уже есть. */
    passwordLink: IssuedPasswordLink | null;
}

/**
 * Пригласить человека в кабинет портала: участник + ссылка установки
 * пароля (письмом; без почты — ссылку передают вручную, она в ответе).
 */
@Injectable()
export class CabinetInviteService {
    constructor(
        private readonly memberships: CabinetMembershipService,
        private readonly passwords: CabinetPasswordService,
        private readonly hasher: PasswordHasher,
    ) {}

    async invite(
        ctx: CabinetContext,
        input: AddMemberInput,
    ): Promise<InviteResult> {
        const { member, user } = await this.memberships.add(ctx, input);
        return { member, passwordLink: await this.passwordLinkFor(user) };
    }

    /**
     * Ссылка установки пароля — только для учётки БЕЗ пароля (новой или
     * ещё не входившей). Учётке с паролем ссылку не выпускаем: пароль
     * действующей учётки меняет только её владелец.
     */
    async passwordLinkFor(user: User): Promise<IssuedPasswordLink | null> {
        return this.hasher.isUsable(user.password)
            ? null
            : this.passwords.issueLink(user, 'setup');
    }
}
