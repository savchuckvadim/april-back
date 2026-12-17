/**
 * Применение одной нормы для всех (norms/apply-common) по нормам,
 * прочитанным в транзакции записи: сверка с тем, что человек видел в
 * предпросмотре (кого заменит, у кого останется своя), будущие личные
 * версии к удалению и черновики — общая и исключения. Бросила — ничего
 * не записывается. Чистые функции.
 */
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { PLAN_PERIMETER_FORBIDDEN_MESSAGE } from '../constants/plan-days.const';
import {
    PLAN_COMMON_NORM_DELETE_NOT_FUTURE_MESSAGE,
    PLAN_COMMON_NORM_STALE_MESSAGE,
} from '../constants/plan-norm-common.const';
import type { PlanNormRecord } from './plan-days.types';
import type { PlanNormDraft } from './plan-legacy.util';
import {
    commonNormDrafts,
    commonNormPreview,
    type PlanCommonNormInput,
    type PlanCommonNormScope,
} from './plan-norm-common.util';

/** Общая норма с исключениями и то, что человек видел в предпросмотре. */
export interface PlanCommonNormApplyInput extends PlanCommonNormInput {
    /** id заменяемых версий из предпросмотра (replaced). */
    expectedReplacedIds: readonly string[];
    /** id остающихся личных версий из предпросмотра (staysPersonal). */
    expectedStaysIds: readonly string[];
    /** Будущие личные версии из staysPersonal — удалить (без повторов). */
    deleteFutureIds: readonly string[];
}

/** Что записать одной транзакцией: новые версии и id удаляемых. */
export interface PlanNormChange {
    drafts: PlanNormDraft[];
    deleteIds: string[];
}

/** Версии — ровно те, что в списке (порядок и повторы не важны). */
const sameIds = (
    records: readonly PlanNormRecord[],
    ids: readonly string[],
): boolean => {
    const expected = new Set(ids);
    return (
        records.length === expected.size &&
        records.every(record => expected.has(record.id))
    );
};

/** Версии того же сотрудника и показателя с той же датой начала. */
const sameDayVersions = (
    norms: readonly PlanNormRecord[],
    of: PlanNormRecord,
): PlanNormRecord[] =>
    norms.filter(
        norm =>
            norm.userId === of.userId &&
            norm.code === of.code &&
            norm.validFrom === of.validFrom,
    );

/**
 * Будущие личные к удалению: каждая — из остающихся после общей (`stays`)
 * и ещё не началась (позже `today`). Личная сотрудника вне периметра —
 * 403; нет среди остающихся (другой показатель, норма «для всех», уже
 * удалена) или уже началась — 409. Удаляются ВСЕ версии этого сотрудника
 * и показателя с той же датой начала (правка будущей нормы — новая
 * версия с той же датой; в staysPersonal старые отсечены как
 * недействующие): иначе после удаления действовала бы более старая.
 */
function futureToDelete(
    norms: readonly PlanNormRecord[],
    stays: readonly PlanNormRecord[],
    ids: readonly string[],
    inPerimeter: (userId: number) => boolean,
    today: string,
): string[] {
    const byId = new Map(norms.map(norm => [norm.id, norm]));
    const staying = new Set(stays.map(norm => norm.id));
    const removing = new Set<string>();
    for (const id of ids) {
        const norm = byId.get(id);
        if (norm && norm.userId !== null && !inPerimeter(norm.userId)) {
            throw new ForbiddenException(PLAN_PERIMETER_FORBIDDEN_MESSAGE);
        }
        if (!norm || !staying.has(id) || norm.validFrom <= today) {
            throw new ConflictException(
                PLAN_COMMON_NORM_DELETE_NOT_FUTURE_MESSAGE,
            );
        }
        for (const version of sameDayVersions(norms, norm)) {
            removing.add(version.id);
        }
    }
    return [...removing];
}

/**
 * Что записать по нормам из транзакции: предпросмотр пересчитывается тем
 * же правилом и с теми же сотрудниками (`scope`) — заменяемые или
 * остающиеся не те, что видел человек, — 409 «нормы изменились» (так
 * исключение получает то значение, что было в предпросмотре: у новой
 * версии новый id). Затем удаляемые будущие и черновики (у исключения
 * заменять нечего — 409).
 */
export function commonNormChange(
    norms: readonly PlanNormRecord[],
    input: PlanCommonNormApplyInput,
    scope: PlanCommonNormScope,
    today: string,
): PlanNormChange {
    const preview = commonNormPreview(
        norms,
        input.code,
        input.validFrom,
        scope,
    );
    if (
        !sameIds(preview.listed, input.expectedReplacedIds) ||
        !sameIds(preview.stays, input.expectedStaysIds)
    ) {
        throw new ConflictException(PLAN_COMMON_NORM_STALE_MESSAGE);
    }
    return {
        deleteIds: futureToDelete(
            norms,
            preview.stays,
            input.deleteFutureIds,
            scope.inPerimeter,
            today,
        ),
        drafts: commonNormDrafts(norms, input),
    };
}
