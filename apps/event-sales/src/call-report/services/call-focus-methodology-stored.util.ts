import { createHash } from 'crypto';
import {
    CHECKPOINT_KIND_DEFAULT,
    CHECKPOINT_SUBJECT_DEFAULT,
    METHODOLOGY_PASS_MODE_DEFAULT,
    METHODOLOGY_PASS_VOTES_DEFAULT,
    checkpointKindOf,
    checkpointSubjectOf,
    methodologyPassModeOf,
    methodologyPassVotesOf,
    type ResolvedMethodology,
} from '@lib/call-lib/call-report/methodology';
import { hasUncheckedGroups } from '../contracts/methodology-pass-groups.contract';
import type { FocusPassResult } from './call-focus-stored.util';

/**
 * Сохранённый ответ прохода методики у неполного разбора (правка ревью
 * 02.12.2026): когда его можно взять повторно и когда сохранять.
 *
 * Метка — `код@версия`, а у конфига с видами пунктов, словами клиента,
 * режимом групп или голосованием — ещё короткий отпечаток пунктов, которые
 * спрашивают модель (код, вид, чьи слова), режима прохода и голосования:
 * правка конфига на месте без смены версии (пункт стал ошибкой, режим
 * сменился, голосование включено) не берёт старый ответ. Сведённый ответ
 * голосования хранится с признаками unstable и votes у пунктов.
 * У конфига без новых полей метка прежняя до символа. Версия методики в
 * разборе и ряд оценок метку не видят. Неполный ответ режима групп
 * (непроверенные группы) не сохраняется и не берётся. Чистые функции.
 */

/** Длина отпечатка в метке, знаков. */
const FINGERPRINT_LENGTH = 8;

/** Метка сохранённого ответа прохода методики. */
export function methodologyPassTagOf(resolved: ResolvedMethodology): string {
    const { methodology } = resolved;
    const asked = methodology.checkpoints.filter(
        checkpoint => checkpoint.rule === undefined,
    );
    const passMode = methodologyPassModeOf(methodology);
    const passVotes = methodologyPassVotesOf(methodology);
    const voting = passVotes !== METHODOLOGY_PASS_VOTES_DEFAULT;
    const customized =
        passMode !== METHODOLOGY_PASS_MODE_DEFAULT ||
        voting ||
        asked.some(
            checkpoint =>
                checkpointKindOf(checkpoint) !== CHECKPOINT_KIND_DEFAULT ||
                checkpointSubjectOf(checkpoint) !== CHECKPOINT_SUBJECT_DEFAULT,
        );
    if (!customized) return resolved.versionTag;
    // Голосование — в отпечатке, только когда оно включено: у конфига без
    // passVotes (и с passVotes: 1) отпечаток прежний до символа.
    const source = JSON.stringify({
        passMode,
        items: asked.map(checkpoint => [
            checkpoint.code,
            checkpointKindOf(checkpoint),
            checkpointSubjectOf(checkpoint),
        ]),
        ...(voting ? { passVotes } : {}),
    });
    const fingerprint = createHash('sha1')
        .update(source)
        .digest('hex')
        .slice(0, FINGERPRINT_LENGTH);
    return `${resolved.versionTag}#${fingerprint}`;
}

/**
 * Сохранённый ответ прохода годится повторно: у портала та же методика с
 * той же меткой и ответ полный (без непроверенных групп).
 */
export function reusableMethodologyPass(
    kept: { tag: string; result: FocusPassResult } | undefined,
    resolved: ResolvedMethodology | null,
): FocusPassResult | null {
    if (kept === undefined || resolved === null) return null;
    if (kept.tag !== methodologyPassTagOf(resolved)) return null;
    return hasUncheckedGroups(kept.result) ? null : kept.result;
}

/** Что сохранить у неполного разбора: полный ответ с меткой; иначе ничего. */
export function methodologyPassToStore(
    result: FocusPassResult | null,
    resolved: ResolvedMethodology | null,
): { tag: string; result: FocusPassResult } | null {
    if (result === null || resolved === null || hasUncheckedGroups(result)) {
        return null;
    }
    return { tag: methodologyPassTagOf(resolved), result };
}
