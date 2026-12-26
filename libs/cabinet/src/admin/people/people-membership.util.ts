import { UserInputException } from '@lib/core/filters/user-input.exception';
import {
    CABINET_ROLE_LABELS,
    isCabinetRole,
} from '../../domain/cabinet.constants';
import type { MembershipWithUser } from '../../persistence/cabinet-membership.repository';
import { normalizeEmail } from '../../persistence/cabinet-user.repository';
import { personName } from '../cabinet-organization.view';

/** Учётка из списка портала; нет её — экран показывает старые данные. */
export function requireRow(
    rows: readonly MembershipWithUser[],
    membershipId: string,
): MembershipWithUser {
    const row = rows.find(item => item.id === membershipId);
    if (!row) {
        throw new UserInputException(
            'Человек не найден на этом портале — обновите страницу',
        );
    }
    return row;
}

export function assertNotRevoked(row: MembershipWithUser): void {
    if (row.revokedAt) {
        throw new UserInputException('Доступ снят — сначала верните доступ');
    }
}

/**
 * Один пользователь Битрикса — одна учётка на портале: по этой связи
 * фрейм узнаёт человека. Занимают её действующие учётки и заявки; снятый
 * доступ связь не держит.
 *
 * @param exceptMembershipId учётка, которой связь и ставят
 */
export function assertBitrixUserFree(
    rows: readonly MembershipWithUser[],
    bitrixUserId: string,
    exceptMembershipId: string | null,
): void {
    const holder = rows.find(
        row =>
            row.bitrixUserId === bitrixUserId &&
            row.revokedAt === null &&
            row.id !== exceptMembershipId,
    );
    if (!holder) return;
    const role = isCabinetRole(holder.role) ? holder.role : 'member';
    throw new UserInputException(
        `Этот сотрудник Битрикс24 уже привязан к учётке: ${personName(holder.user)} (${CABINET_ROLE_LABELS[role]})`,
    );
}

/**
 * Человека можно завести: пользователь Битрикса свободен, а учётка с этим
 * email не занята другим сотрудником — общий ящик двух людей переставил бы
 * связь молча.
 *
 * @param rows все учётки портала, со снятыми доступами
 * @param person email — как он хранится (`normalizeEmail`)
 */
export function assertPersonFree(
    rows: readonly MembershipWithUser[],
    person: { email: string; bitrixUserId?: string },
): void {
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
