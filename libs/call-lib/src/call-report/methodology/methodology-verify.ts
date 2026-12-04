import type { TranscriptSegment } from '../../transcription/types/transcript-segment.types';
import { evidenceIndexOf } from '../transcript-anchor';
import type { CheckpointResult } from './methodology-result.types';
import {
    checkpointSubjectOf,
    type CheckpointSubject,
    type Methodology,
    type MethodologyCheckpoint,
} from './methodology.types';
import {
    findCheckpointQuote,
    type CheckpointQuoteFinding,
} from './methodology-verify-quote';
import {
    withDisputeReason,
    type CheckpointDisputeReason,
} from './methodology-verify.types';

export {
    exactQuoteStarts,
    quoteWithoutMarks,
} from './methodology-verify-quote';

/**
 * Проверка вердиктов методики кодом по расшифровке (`verify` конфига):
 * только пункты «выполнен» по ответу модели (правила кода не спорят), на
 * тех же репликах, что видела модель. Есть ли цитата и где она — см.
 * methodology-verify-quote (дословно при любой длине, цитата из коротких
 * частей — по частям, иначе поиск места, как у времени пункта).
 *
 * - quote_not_found — пункт требует дословной цитаты (evidence: quote), у
 *   расшифровки есть реплики со временем, цитаты нет (или вместо неё
 *   заглушка), а различимая цитата не нашлась ни дословно, ни поиском.
 *   Короткая или неразличимая цитата без дословного вхождения (у цитаты
 *   из коротких частей — хотя бы одной части) — не «спорно», а «не
 *   проверено» (unchecked): судить по ней нельзя.
 * - wrong_speaker — пункт требует дословной цитаты, и ВСЕ места, где она
 *   (или фрагмент, по которому нашлось место) звучит, сказаны одной
 *   известной стороной, и это не та, чьи слова нужны пункту (`subject`, по
 *   умолчанию менеджер). Хотя бы одно место у нужной стороны, неизвестная
 *   сторона (подписей нет или сняты) или реплики обеих сторон в одном
 *   месте — вердикта нет. Пункты-факты так не проверяются.
 *
 * Пункты с найденным местом без спора уходят в проверку моделью
 * (`verify.quotes`) с репликами вокруг места у нужной стороны (если есть);
 * короткая цитата в нескольких местах и цитата из частей, найденных
 * порознь, — проверить моделью не с чем (unplaced). Чистые функции.
 */

/** Пункт для проверки цитаты моделью: выполнен, место цитаты найдено, не спорный. */
export interface LocatedCheckpointQuote {
    code: string;
    quote: string;
    /** Позиции найденных реплик в сегментах по возрастанию. */
    positions: number[];
}

/** Итог проверки кодом. */
export interface CheckpointCodeCheck {
    /** Спорные пункты: код → причины. */
    disputes: Record<string, CheckpointDisputeReason[]>;
    /** Пункты с найденным местом цитаты без спора — по порядку итога. */
    located: LocatedCheckpointQuote[];
    /** Короткая или неразличимая цитата без дословного вхождения — не проверить. */
    unchecked: string[];
    /** Цитата есть, но одного места у неё нет — моделью проверить не с чем. */
    unplaced: string[];
}

/**
 * Чьи найденные реплики: одна известная сторона; есть неизвестная или
 * обе стороны — null.
 */
export function speakerOfPositions(
    segments: readonly TranscriptSegment[],
    positions: readonly number[],
): CheckpointSubject | null {
    const speakers = new Set(
        positions.map(position => segments[position]?.speaker ?? 'unknown'),
    );
    if (speakers.size !== 1) return null;
    const [speaker] = [...speakers];
    return speaker === 'manager' || speaker === 'client' ? speaker : null;
}

/**
 * Вердикт о говорящем по всем местам цитаты: хотя бы одно у нужной
 * стороны — ok; все места одной известной другой стороны — wrong; иначе
 * (мест нет, неизвестная сторона, обе стороны в одном месте) — unknown.
 */
export function speakerVerdictOf(
    segments: readonly TranscriptSegment[],
    occurrences: readonly (readonly number[])[],
    subject: CheckpointSubject,
): 'ok' | 'wrong' | 'unknown' {
    const speakers = occurrences.map(positions =>
        speakerOfPositions(segments, positions),
    );
    if (speakers.some(speaker => speaker === subject)) return 'ok';
    if (speakers.length === 0 || speakers.some(speaker => speaker === null)) {
        return 'unknown';
    }
    return 'wrong';
}

/** Место для показа модели: у нужной стороны, если оно есть. */
function contextPlaceOf(
    segments: readonly TranscriptSegment[],
    finding: Extract<CheckpointQuoteFinding, { kind: 'placed' }>,
    subject: CheckpointSubject,
): number[] {
    return (
        finding.occurrences.find(
            positions => speakerOfPositions(segments, positions) === subject,
        ) ?? finding.place
    );
}

/**
 * Спорить можно только с «выполнен» по ответу модели. Неустойчивый пункт
 * (ответы попыток голосования разошлись) не проверяется: вердикта у него
 * всё равно нет.
 */
const isCheckable = (result: CheckpointResult): boolean =>
    result.status === 'done' &&
    result.source === 'model' &&
    result.unstable !== true;

/** Проверки кодом: цитата есть и сказана той стороной, чьи слова нужны. */
export function checkCheckpointQuotes(
    methodology: Pick<Methodology, 'checkpoints'>,
    results: readonly CheckpointResult[],
    segments: readonly TranscriptSegment[] | null | undefined,
): CheckpointCodeCheck {
    const check: CheckpointCodeCheck = {
        disputes: {},
        located: [],
        unchecked: [],
        unplaced: [],
    };
    const replies = segments ?? [];
    const index = evidenceIndexOf(replies);
    if (index === null) return check;
    const configs = new Map<string, MethodologyCheckpoint>(
        methodology.checkpoints.map(checkpoint => [
            checkpoint.code,
            checkpoint,
        ]),
    );
    for (const result of results.filter(isCheckable)) {
        const config = configs.get(result.code);
        if (config === undefined) continue;
        const byQuote = config.evidence === 'quote';
        const finding = findCheckpointQuote(index, result.quote);
        if (finding.kind === 'missing' || finding.kind === 'unchecked') {
            if (!byQuote) continue;
            if (finding.kind === 'unchecked') check.unchecked.push(result.code);
            else {
                check.disputes = withDisputeReason(
                    check.disputes,
                    result.code,
                    'quote_not_found',
                );
            }
            continue;
        }
        const subject = checkpointSubjectOf(config);
        if (
            byQuote &&
            speakerVerdictOf(replies, finding.occurrences, subject) === 'wrong'
        ) {
            check.disputes = withDisputeReason(
                check.disputes,
                result.code,
                'wrong_speaker',
            );
            continue;
        }
        if (finding.kind === 'unplaced') {
            check.unplaced.push(result.code);
            continue;
        }
        check.located.push({
            code: result.code,
            quote: finding.quote,
            positions: contextPlaceOf(replies, finding, subject),
        });
    }
    return check;
}
