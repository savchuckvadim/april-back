import { HttpException, Injectable, Logger } from '@nestjs/common';
import { isEmail } from 'class-validator';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import type { CabinetContext } from '../../domain/cabinet-context';
import {
    CabinetAssignableRole,
    isCabinetMemberRole,
} from '../../domain/cabinet.constants';
import { CabinetInviteService } from '../../members/cabinet-invite.service';
import {
    AddMemberResult,
    CabinetMembershipService,
    requirePortal,
} from '../../members/cabinet-membership.service';
import {
    CabinetMembershipRepository,
    MembershipWithUser,
} from '../../persistence/cabinet-membership.repository';
import { normalizeEmail } from '../../persistence/cabinet-user.repository';
import { CabinetEmailConfirmService } from '../../session/cabinet-email-confirm.service';
import type { IssuedLink } from '../../session/issued-link';
import {
    CabinetPeopleReadService,
    personOfMembership,
} from './cabinet-people-read.service';
import { assertBitrixUserFree } from './people-membership.util';
import type { PersonView } from './people.view';

/** Письмо новому человеку: ссылка на пароль, на подтверждение почты, ничего. */
export const PEOPLE_LETTERS = ['password', 'confirm', 'none'] as const;
export type PeopleLetter = (typeof PEOPLE_LETTERS)[number];

/** Сколько людей заводят одним запросом. */
export const PEOPLE_ADD_LIMIT = 50;

export interface AddPersonInput {
    bitrixUserId?: string;
    email: string;
    firstName: string;
    lastName: string;
    role?: CabinetAssignableRole;
}

export interface AddPersonResult {
    email: string;
    /** Из запроса — по нему экран находит строку. */
    bitrixUserId: string | null;
    ok: boolean;
    error: string | null;
    person: PersonView | null;
    link: IssuedLink | null;
}

/** Итог по одному человеку до чтения таблицы. */
interface AddOutcome {
    email: string;
    bitrixUserId: string | null;
    error: string | null;
    membershipId: string | null;
    link: IssuedLink | null;
}

const UNEXPECTED =
    'Не получилось — попробуйте ещё раз; если повторится, напишите разработчикам';

/**
 * Завести сотрудников портала в кабинет — одного или пачкой. Люди заводятся
 * по очереди, отказ по одному не отменяет остальных: итог — по каждому.
 * Повторить можно: заведённый второй раз остаётся при своей роли.
 */
@Injectable()
export class CabinetPeopleAddService {
    private readonly logger = new Logger(CabinetPeopleAddService.name);

    constructor(
        private readonly memberships: CabinetMembershipRepository,
        private readonly members: CabinetMembershipService,
        private readonly invites: CabinetInviteService,
        private readonly emailConfirm: CabinetEmailConfirmService,
        private readonly reader: CabinetPeopleReadService,
    ) {}

    async add(
        ctx: CabinetContext,
        people: readonly AddPersonInput[],
        letter: PeopleLetter,
    ): Promise<AddPersonResult[]> {
        const portal = requirePortal(ctx);
        if (people.length === 0 || people.length > PEOPLE_ADD_LIMIT) {
            throw new UserInputException(
                `За один раз заводят от 1 до ${PEOPLE_ADD_LIMIT} человек`,
            );
        }
        const seen = new Set<string>();
        const outcomes: AddOutcome[] = [];
        for (const input of people) {
            const person = { ...input, email: normalizeEmail(input.email) };
            outcomes.push(await this.addOne(ctx, person, letter, seen));
            seen.add(person.email);
        }
        const table = await this.reader.read(portal);
        return outcomes.map(({ membershipId, ...outcome }) => ({
            ...outcome,
            ok: outcome.error === null,
            person: membershipId
                ? personOfMembership(table.people, membershipId)
                : null,
        }));
    }

    private async addOne(
        ctx: CabinetContext,
        person: AddPersonInput,
        letter: PeopleLetter,
        seen: ReadonlySet<string>,
    ): Promise<AddOutcome> {
        const outcome: AddOutcome = {
            email: person.email,
            bitrixUserId: person.bitrixUserId ?? null,
            error: null,
            membershipId: null,
            link: null,
        };
        try {
            assertPerson(person, seen);
            await this.assertFree(ctx, person);
            const added = await this.members.add(ctx, {
                email: person.email,
                firstName: person.firstName.trim(),
                lastName: person.lastName.trim(),
                bitrixUserId: person.bitrixUserId,
            });
            outcome.membershipId = added.member.id;
            await this.assignRole(added, person.role);
            outcome.link = await this.letterFor(added, letter);
        } catch (error) {
            const reason = this.reasonOf(error, person.email);
            outcome.error = outcome.membershipId
                ? `Доступ выдан, но не всё удалось. ${reason}`
                : reason;
        }
        return outcome;
    }

    /**
     * Пользователь Битрикса свободен, а учётка с этим email не занята
     * другим сотрудником: общий ящик двух людей переставил бы связь молча.
     */
    private async assertFree(
        ctx: CabinetContext,
        person: AddPersonInput,
    ): Promise<void> {
        const rows = await this.memberships.listByPortal(requirePortal(ctx).id);
        const own =
            rows.find(
                row => normalizeEmail(row.user.email ?? '') === person.email,
            ) ?? null;
        if (own && isLinkedElsewhere(own, person.bitrixUserId)) {
            throw new UserInputException(
                'Учётка с этим email уже привязана к другому сотруднику Битрикс24 — укажите другой email или смените связь у неё',
            );
        }
        // У снятой учётки связь осталась — с ней доступ и вернётся.
        const bitrixUserId = person.bitrixUserId ?? own?.bitrixUserId;
        if (bitrixUserId) {
            assertBitrixUserFree(rows, bitrixUserId, own?.id ?? null);
        }
    }

    /** Должность — после добавления; владельцу её не ставим. */
    private async assignRole(
        { member }: AddMemberResult,
        role: CabinetAssignableRole | undefined,
    ): Promise<void> {
        if (!role || role === member.role) return;
        if (!isCabinetMemberRole(member.role)) return;
        await this.memberships.setRole(member.id, role);
    }

    private async letterFor(
        { user }: AddMemberResult,
        letter: PeopleLetter,
    ): Promise<IssuedLink | null> {
        switch (letter) {
            case 'password':
                return this.invites.passwordLinkFor(user);
            case 'confirm':
                return this.emailConfirm.issueLink(user);
            case 'none':
                return null;
        }
    }

    /** Отказ — словами сервиса; сбой — общим текстом, подробности в журнал. */
    private reasonOf(error: unknown, email: string): string {
        if (error instanceof HttpException && error.getStatus() < 500) {
            return error.message;
        }
        this.logger.error(
            `Заведение ${email} прервано: ${
                error instanceof Error
                    ? (error.stack ?? error.message)
                    : String(error)
            }`,
        );
        return UNEXPECTED;
    }
}

/** Проверка по каждому: опечатка в одной почте не отменяет всю пачку. */
function assertPerson(person: AddPersonInput, seen: ReadonlySet<string>): void {
    if (!isEmail(person.email)) {
        throw new UserInputException('Укажите корректный email');
    }
    if (seen.has(person.email)) {
        throw new UserInputException(
            'Этот email уже есть в списке — у каждого человека должен быть свой',
        );
    }
    if (!person.firstName.trim() || !person.lastName.trim()) {
        throw new UserInputException('Укажите имя и фамилию');
    }
}

function isLinkedElsewhere(
    row: MembershipWithUser,
    bitrixUserId: string | undefined,
): boolean {
    return Boolean(
        !row.revokedAt &&
            bitrixUserId &&
            row.bitrixUserId &&
            row.bitrixUserId !== bitrixUserId,
    );
}
