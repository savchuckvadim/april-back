import type { EBxDepartmentHeadType } from '@lib/bx-department/dto/bx-department-structure.dto';
import {
    KPI_RECORD_TAGS_DENIAL,
    KPI_RECORD_TAGS_ROLE,
    KPI_RECORD_TAGS_SELF_WINDOW_MS,
    type KpiRecordTagsDenial,
    type KpiRecordTagsRole,
} from '../kpi-record-tags.const';

/** Руководитель по структуре отдела продаж: чем руководит и над кем. */
export interface KpiRecordTagsHeadFacts {
    readonly headOf: EBxDepartmentHeadType | null;
    readonly subordinateIds: readonly number[];
}

/** Что известно о правящем и записи. */
export interface KpiRecordTagsAccessFacts {
    readonly requesterId: number;
    /** Ответственный записи; null — не указан. */
    readonly responsibleId: number | null;
    /** Создание записи KPI (время сервера Битрикса); null — не прочитано. */
    readonly createdAt: Date | null;
    readonly now: Date;
    /** Суперпользователь вендора; null — проверка не удалась. */
    readonly isSuperUser: boolean | null;
    /** Структура отдела; null — не прочитана. */
    readonly head: KpiRecordTagsHeadFacts | null;
}

export type KpiRecordTagsAccess =
    | {
          readonly allowed: true;
          readonly role: KpiRecordTagsRole;
          /** До какого момента правка открыта; null — всегда. */
          readonly editableUntil: Date | null;
      }
    | {
          readonly allowed: false;
          readonly reason: KpiRecordTagsDenial;
          readonly editableUntil: Date | null;
      };

const allow = (
    role: KpiRecordTagsRole,
    editableUntil: Date | null,
): KpiRecordTagsAccess => ({ allowed: true, role, editableUntil });

const deny = (
    reason: KpiRecordTagsDenial,
    editableUntil: Date | null,
): KpiRecordTagsAccess => ({ allowed: false, reason, editableUntil });

/**
 * Права на «Изменить признаки» (решения владельца 21.12.2026), чистая
 * функция:
 *  - суперпользователь — всегда;
 *  - руководитель (группы, ОП или ЦУП по структуре) — записи подчинённых и
 *    свои, всегда;
 *  - сам сотрудник — свои записи 72 часа от создания записи;
 *  - прочие — нет.
 * Не прочитана структура или статус суперпользователя, и без них права не
 * доказать — «не удалось проверить», а не «нельзя».
 */
export function kpiRecordTagsAccess(
    facts: KpiRecordTagsAccessFacts,
): KpiRecordTagsAccess {
    if (facts.isSuperUser === true) {
        return allow(KPI_RECORD_TAGS_ROLE.superuser, null);
    }
    const responsibleId = facts.responsibleId;
    const isOwn = responsibleId !== null && responsibleId === facts.requesterId;
    const head = facts.head;
    if (
        head &&
        head.headOf !== null &&
        (isOwn ||
            (responsibleId !== null &&
                head.subordinateIds.includes(responsibleId)))
    ) {
        return allow(KPI_RECORD_TAGS_ROLE.head, null);
    }
    const until = facts.createdAt
        ? new Date(facts.createdAt.getTime() + KPI_RECORD_TAGS_SELF_WINDOW_MS)
        : null;
    if (isOwn && until && facts.now.getTime() <= until.getTime()) {
        return allow(KPI_RECORD_TAGS_ROLE.self, until);
    }
    if (head === null || facts.isSuperUser === null || (isOwn && !until)) {
        return deny(KPI_RECORD_TAGS_DENIAL.unavailable, until);
    }
    return deny(
        isOwn
            ? KPI_RECORD_TAGS_DENIAL.selfExpired
            : KPI_RECORD_TAGS_DENIAL.foreign,
        until,
    );
}
