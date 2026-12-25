import { Injectable } from '@nestjs/common';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import type { CabinetContext } from '../../domain/cabinet-context';
import {
    CabinetAssignableRole,
    isCabinetMemberRole,
} from '../../domain/cabinet.constants';
import {
    CabinetMembershipService,
    requirePortal,
} from '../../members/cabinet-membership.service';
import {
    CabinetMembershipRepository,
    MembershipWithUser,
} from '../../persistence/cabinet-membership.repository';
import {
    CabinetPeopleReadService,
    personOfMembership,
} from './cabinet-people-read.service';
import { asUserInput } from './people-errors.util';
import {
    assertBitrixUserFree,
    assertNotRevoked,
    requireRow,
} from './people-membership.util';
import type { PersonView } from './people.view';

export interface PersonChange {
    /** `owner` — передача прав владельца. */
    role?: CabinetAssignableRole | 'owner';
    /** null — отвязать от пользователя Битрикса. */
    bitrixUserId?: string | null;
}

/**
 * Роль и связь учётки с пользователем Битрикса. Сначала все проверки,
 * потом запись: отказ не оставляет изменение наполовину.
 */
@Injectable()
export class CabinetPeopleUpdateService {
    constructor(
        private readonly memberships: CabinetMembershipRepository,
        private readonly members: CabinetMembershipService,
        private readonly reader: CabinetPeopleReadService,
    ) {}

    async update(
        ctx: CabinetContext,
        membershipId: string,
        change: PersonChange,
    ): Promise<PersonView> {
        const portal = requirePortal(ctx);
        const rows = await this.memberships.listByPortal(portal.id);
        const row = requireRow(rows, membershipId);
        const { bitrixUserId } = change;
        const role = change.role ?? undefined; // null из тела — «не менять»
        if (role === undefined && bitrixUserId === undefined) {
            throw new UserInputException(
                'Нечего менять: укажите роль или сотрудника Битрикс24',
            );
        }
        if (role !== undefined) assertRoleChange(row, role);
        if (bitrixUserId) assertBitrixUserFree(rows, bitrixUserId, row.id);

        if (role !== undefined) await this.applyRole(ctx, row, role);
        if (bitrixUserId !== undefined && bitrixUserId !== row.bitrixUserId) {
            await this.memberships.setBitrixUser(row.id, bitrixUserId);
        }

        const { people } = await this.reader.read(portal);
        return personOfMembership(people, row.id);
    }

    /**
     * Заявку сначала принимаем. Если владельца на портале ещё нет, приём
     * сам делает человека владельцем — должность тогда не записываем.
     */
    private async applyRole(
        ctx: CabinetContext,
        row: MembershipWithUser,
        role: CabinetAssignableRole | 'owner',
    ): Promise<void> {
        const current =
            row.role === 'pending'
                ? (await asUserInput(this.members.approve(ctx, row.id))).role
                : row.role;
        if (current === role) return;
        if (role === 'owner') {
            await asUserInput(this.members.makeOwner(ctx, row.id));
        } else if (current !== 'owner') {
            await this.memberships.setRole(row.id, role);
        }
    }
}

/** Снятому доступу роль не меняем, владельца — только передачей прав. */
function assertRoleChange(
    row: MembershipWithUser,
    role: CabinetAssignableRole | 'owner',
): void {
    assertNotRevoked(row);
    if (row.role === 'owner' && isCabinetMemberRole(role)) {
        throw new UserInputException(
            'Сначала передайте права владельца другому человеку',
        );
    }
}
