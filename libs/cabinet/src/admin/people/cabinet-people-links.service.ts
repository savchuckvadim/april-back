import { Injectable } from '@nestjs/common';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import type {
    CabinetContext,
    CabinetPortalRef,
} from '../../domain/cabinet-context';
import { requirePortal } from '../../members/cabinet-membership.service';
import {
    CabinetMembershipRepository,
    MembershipWithUser,
} from '../../persistence/cabinet-membership.repository';
import type { TelegramPerson } from '../../persistence/cabinet-telegram-binding.repository';
import { CabinetEmailConfirmService } from '../../session/cabinet-email-confirm.service';
import type { IssuedLink } from '../../session/issued-link';
import { CabinetTelegramInviteService } from '../../telegram/cabinet-telegram-invite.service';
import type { IssuedTelegramCode } from '../../telegram/telegram-link-code';
import { assertNotRevoked, requireRow } from './people-membership.util';

/** Кому ссылка: учётке или сотруднику Битрикса — что-то одно. */
export interface TelegramLinkTarget {
    membershipId?: string;
    bitrixUserId?: string;
}

/** Ссылки, которые администратор April выпускает за человека. */
@Injectable()
export class CabinetPeopleLinksService {
    constructor(
        private readonly memberships: CabinetMembershipRepository,
        private readonly telegram: CabinetTelegramInviteService,
        private readonly emailConfirm: CabinetEmailConfirmService,
    ) {}

    async telegramLink(
        ctx: CabinetContext,
        target: TelegramLinkTarget,
    ): Promise<IssuedTelegramCode> {
        const portal = requirePortal(ctx);
        return this.telegram.issue(portal, await this.personOf(portal, target));
    }

    async emailConfirmLink(
        ctx: CabinetContext,
        membershipId: string,
    ): Promise<IssuedLink> {
        const row = await this.requireActive(requirePortal(ctx), membershipId);
        return this.emailConfirm.issueLink(row.user);
    }

    /**
     * Учётка подтягивается и по пользователю Битрикса: чат тогда привязан к
     * человеку целиком и переживёт смену связи. Нет учётки — не беда:
     * рассылки уходят и тем, кого в кабинет не заводили.
     */
    private async personOf(
        portal: CabinetPortalRef,
        { membershipId, bitrixUserId }: TelegramLinkTarget,
    ): Promise<TelegramPerson> {
        if (membershipId && !bitrixUserId) {
            const row = await this.requireActive(portal, membershipId);
            return { userId: row.userId, bitrixUserId: row.bitrixUserId };
        }
        if (bitrixUserId && !membershipId) {
            const row = await this.memberships.findActiveByBitrix(
                portal.id,
                bitrixUserId,
            );
            return { bitrixUserId, userId: row?.userId ?? null };
        }
        throw new UserInputException(
            'Укажите человека: либо учётку, либо сотрудника Битрикс24',
        );
    }

    private async requireActive(
        portal: CabinetPortalRef,
        membershipId: string,
    ): Promise<MembershipWithUser> {
        const row = requireRow(
            await this.memberships.listByPortal(portal.id),
            membershipId,
        );
        assertNotRevoked(row);
        return row;
    }
}
