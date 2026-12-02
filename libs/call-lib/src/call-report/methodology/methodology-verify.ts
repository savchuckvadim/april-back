import type { TranscriptSegment } from '../../transcription/types/transcript-segment.types';
import { locateCheckpointTimes } from './methodology-checkpoint-times';
import type { CheckpointResult } from './methodology-result.types';
import {
    checkpointSubjectOf,
    type CheckpointSubject,
    type Methodology,
} from './methodology.types';
import {
    withDisputeReason,
    type CheckpointDisputeReason,
} from './methodology-verify.types';

/**
 * Проверка вердиктов методики кодом по расшифровке (`verify` конфига):
 * только пункты «выполнен» по ответу модели (правила кода не спорят), на
 * тех же репликах, что видела модель, и тем же поиском цитаты, что ставит
 * время пункта (methodology-checkpoint-times).
 *
 * - quote_not_found — пункт требует дословной цитаты (evidence: quote), у
 *   расшифровки есть реплики со временем, а цитата не нашлась (времени у
 *   пункта нет). Пункты-факты (evidence: fact) так не проверяются: цитата у
 *   них по возможности.
 * - wrong_speaker — пункт требует дословной цитаты (evidence: quote),
 *   цитата нашлась, у найденных реплик одна известная сторона, и это не
 *   та, чьи слова нужны пункту (`subject`, по умолчанию менеджер). Сторона
 *   неизвестна (разметки говорящих нет) или цитата захватила реплики обеих
 *   сторон — вердикта нет. У пунктов-фактов цитата по возможности и может
 *   быть словами другой стороны — их так не проверяем (решение 02.12.2026).
 *
 * Пункты с найденной цитатой без спора уходят в проверку моделью
 * (`verify.quotes`). Чистые функции.
 */

/** Пункт для проверки цитаты моделью: выполнен, цитата нашлась, не спорный. */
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
    /** Пункты с найденной цитатой без спора — по порядку итога. */
    located: LocatedCheckpointQuote[];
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

/** Спорить можно только с «выполнен» по ответу модели. */
const isCheckable = (result: CheckpointResult): boolean =>
    result.status === 'done' && result.source === 'model';

/** Проверки кодом: цитата нашлась и сказана той стороной, чьи слова нужны. */
export function checkCheckpointQuotes(
    methodology: Pick<Methodology, 'checkpoints'>,
    results: readonly CheckpointResult[],
    segments: readonly TranscriptSegment[] | null | undefined,
): CheckpointCodeCheck {
    const replies = segments ?? [];
    const configs = new Map(
        methodology.checkpoints.map(checkpoint => [
            checkpoint.code,
            checkpoint,
        ]),
    );
    let disputes: Record<string, CheckpointDisputeReason[]> = {};
    const located: LocatedCheckpointQuote[] = [];
    const placed = locateCheckpointTimes(results.filter(isCheckable), replies);
    for (const { checkpoint, positions } of placed) {
        const config = configs.get(checkpoint.code);
        if (config === undefined) continue;
        if (positions === null || checkpoint.quote === null) {
            if (replies.length > 0 && config.evidence === 'quote') {
                disputes = withDisputeReason(
                    disputes,
                    checkpoint.code,
                    'quote_not_found',
                );
            }
            continue;
        }
        const speaker =
            config.evidence === 'quote'
                ? speakerOfPositions(replies, positions)
                : null;
        if (speaker !== null && speaker !== checkpointSubjectOf(config)) {
            disputes = withDisputeReason(
                disputes,
                checkpoint.code,
                'wrong_speaker',
            );
            continue;
        }
        located.push({
            code: checkpoint.code,
            quote: checkpoint.quote,
            positions,
        });
    }
    return { disputes, located };
}
