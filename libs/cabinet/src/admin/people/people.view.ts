import type { TelegramBinding, User } from 'generated/prisma';
import type { PortalEmployee } from '@lib/bx-department/lib/portal-employees.util';
import type { CabinetRole } from '../../domain/cabinet.constants';
import { toMemberView } from '../../members/cabinet-member.view';
import type { MembershipWithUser } from '../../persistence/cabinet-membership.repository';
import { listsOfPerson, type PeopleListMembers } from './people-list-ids.util';
import type { PeopleListCode } from './people-lists.registry';

/** Не заведён, заявка, заведён, доступ снят. */
export const PERSON_STATUSES = [
    'none',
    'request',
    'active',
    'revoked',
] as const;
export type PersonStatus = (typeof PERSON_STATUSES)[number];

/** Сотрудник Битрикса — то, что показывает строка. */
export interface PersonEmployee {
    name: string;
    position: string | null;
    departments: string[];
    email: string | null;
}

/** Учётка кабинета на этом портале. */
export interface PersonMember {
    id: string;
    email: string | null;
    firstName: string;
    lastName: string;
    role: CabinetRole;
    revoked: boolean;
    hasPassword: boolean;
    emailVerified: boolean;
}

export interface PersonTelegram {
    bindingId: string;
    username: string | null;
    displayName: string | null;
}

/** Строка таблицы «кто есть кто». */
export interface PersonView {
    /** `bx:<id>` либо `member:<id членства>`. */
    key: string;
    bitrixUserId: string | null;
    /** null — в Битриксе не найден или уволен. */
    employee: PersonEmployee | null;
    /** null — учётки нет. */
    member: PersonMember | null;
    telegram: PersonTelegram[];
    lists: PeopleListCode[];
    status: PersonStatus;
}

/** Всё, из чего собирается таблица. */
export interface PeopleFacts {
    /** Действующие сотрудники Битрикса в том порядке, как он отдал. */
    employees: readonly PortalEmployee[];
    /** Учётки портала — с заявками и снятыми доступами. */
    members: readonly MembershipWithUser[];
    /** Действующие привязки Telegram. */
    bindings: readonly TelegramBinding[];
    lists: PeopleListMembers;
    hasPassword: (user: User) => boolean;
}

/**
 * Таблица сотрудников портала: одна строка на человека. Сотрудник
 * Битрикса, учётка с этой связью и ID из списков сходятся в одну строку;
 * учётка без связи и ID, которых в Битриксе больше нет, — отдельными
 * строками, чтобы их было видно и можно было убрать.
 *
 * К одному пользователю Битрикса привязано несколько учёток — главная
 * (действующая, потом заявка, потом снятая; среди равных — первая
 * заведённая) стоит в строке сотрудника, остальные — своими строками.
 * Списки ведутся по пользователю Битрикса, поэтому они только в его строке.
 */
export function buildPeople(facts: PeopleFacts): PersonView[] {
    const employees = new Map(
        facts.employees.map(employee => [String(employee.id), employee]),
    );
    const linked = new Map<string, MembershipWithUser[]>();
    const unlinked: MembershipWithUser[] = [];
    for (const member of facts.members) {
        if (!member.bitrixUserId) {
            unlinked.push(member);
            continue;
        }
        const same = linked.get(member.bitrixUserId) ?? [];
        linked.set(member.bitrixUserId, [...same, member]);
    }
    const bitrixUserIds = new Set([
        ...employees.keys(),
        ...linked.keys(),
        ...[...facts.lists.values()].flat(),
    ]);

    const rows: PersonView[] = [];
    for (const bitrixUserId of bitrixUserIds) {
        const employee = toPersonEmployee(employees.get(bitrixUserId));
        const [main = null, ...others] = byStatus(
            linked.get(bitrixUserId) ?? [],
        );
        rows.push(
            {
                key: `bx:${bitrixUserId}`,
                bitrixUserId,
                employee,
                member: main && toPersonMember(main, facts.hasPassword),
                telegram: telegramOf(
                    facts.bindings,
                    main?.userId ?? null,
                    bitrixUserId,
                ),
                lists: listsOfPerson(facts.lists, bitrixUserId),
                status: main ? statusOf(main) : 'none',
            },
            ...others.map(member => accountRow(member, employee, facts)),
        );
    }
    rows.push(...unlinked.map(member => accountRow(member, null, facts)));
    return rows.sort((a, b) => rankOf(a) - rankOf(b));
}

/** Строка учётки, у которой нет своей строки пользователя Битрикса. */
function accountRow(
    member: MembershipWithUser,
    employee: PersonEmployee | null,
    facts: PeopleFacts,
): PersonView {
    return {
        key: `member:${member.id}`,
        bitrixUserId: member.bitrixUserId || null,
        employee,
        member: toPersonMember(member, facts.hasPassword),
        telegram: telegramOf(facts.bindings, member.userId, null),
        lists: [],
        status: statusOf(member),
    };
}

function statusOf(member: MembershipWithUser): PersonStatus {
    if (member.revokedAt) return 'revoked';
    return member.role === 'pending' ? 'request' : 'active';
}

const MAIN_ORDER: Record<PersonStatus, number> = {
    active: 0,
    request: 1,
    revoked: 2,
    none: 3,
};

function byStatus(
    members: readonly MembershipWithUser[],
): MembershipWithUser[] {
    return [...members].sort(
        (a, b) => MAIN_ORDER[statusOf(a)] - MAIN_ORDER[statusOf(b)],
    );
}

/**
 * Порядок строк: владелец, остальные заведённые, заявки, не заведённые
 * сотрудники (как отдал Битрикс), ID без сотрудника, снятые.
 */
function rankOf(row: PersonView): number {
    switch (row.status) {
        case 'active':
            return row.member?.role === 'owner' ? 0 : 1;
        case 'request':
            return 2;
        case 'none':
            return row.employee ? 3 : 4;
        case 'revoked':
            return 5;
    }
}

function toPersonEmployee(
    employee: PortalEmployee | undefined,
): PersonEmployee | null {
    if (!employee) return null;
    return {
        name: employee.name,
        position: employee.position,
        departments: employee.departments,
        email: employee.email,
    };
}

function toPersonMember(
    row: MembershipWithUser,
    hasPassword: (user: User) => boolean,
): PersonMember {
    const member = toMemberView(row, hasPassword);
    return {
        id: member.id,
        email: member.email,
        firstName: member.firstName,
        lastName: member.lastName,
        role: member.role,
        revoked: member.revoked,
        hasPassword: member.hasPassword,
        emailVerified: row.user.email_verified_at !== null,
    };
}

/** Чаты человека — те же, куда ему уходят сообщения: по связи или учётке. */
function telegramOf(
    bindings: readonly TelegramBinding[],
    userId: bigint | null,
    bitrixUserId: string | null,
): PersonTelegram[] {
    return bindings
        .filter(
            binding =>
                (bitrixUserId !== null &&
                    binding.bitrixUserId === bitrixUserId) ||
                (userId !== null && binding.userId === userId),
        )
        .map(binding => ({
            bindingId: binding.id,
            username: binding.telegramUsername,
            displayName: binding.displayName,
        }));
}
