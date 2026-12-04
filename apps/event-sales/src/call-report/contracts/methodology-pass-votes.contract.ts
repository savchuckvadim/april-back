import {
    CHECKPOINT_STATUSES,
    type CheckpointStatus,
    type CheckpointVoteFields,
    type CheckpointVotes,
    type MethodologyPassRaw,
} from '@lib/call-lib';

/**
 * Голосование прохода «методика» (`passVotes: 3`, 04.12.2026): при
 * повторном разборе того же разговора менялось 12–15 % выводов по пунктам,
 * решение большинством из трёх ответов модели снижает это до 3 %. Здесь —
 * сведение ответов попыток одного места (вся методика в режиме single или
 * одна группа в режиме groups) в один ответ той же формы. Чистые функции:
 * попытки делает call-focus-methodology-votes.util.
 */

type RawPoint = MethodologyPassRaw['checkpoints'][number];

/** Голоса по статусам — только статусы, за которые кто-то голосовал. */
function votesOf(points: readonly RawPoint[]): CheckpointVotes {
    const votes: CheckpointVotes = {};
    for (const status of CHECKPOINT_STATUSES) {
        const count = points.filter(point => point.status === status).length;
        if (count > 0) votes[status] = count;
    }
    return votes;
}

/** Статус большинства: набрал два голоса и больше; нет — null. */
function majorityOf(votes: CheckpointVotes): CheckpointStatus | null {
    return (
        CHECKPOINT_STATUSES.find(status => (votes[status] ?? 0) >= 2) ?? null
    );
}

/** Пункт ответа без признаков голосования: код, статус, цитата и время. */
const plainPoint = (point: RawPoint): RawPoint => ({
    code: point.code,
    status: point.status,
    quote: point.quote,
    startSec: point.startSec,
    endSec: point.endSec,
});

/**
 * Вывод по пункту из голосов попыток (по порядку попыток): один голос —
 * как есть; статус с двумя голосами и больше — итог, цитата и время из
 * первой попытки, голосовавшей за него и давшей цитату (ни одна не дала —
 * цитаты нет); иначе — неустойчив: статус, цитата и время из первой
 * попытки. Голоса — только при расхождении.
 */
function votedPoint(points: readonly RawPoint[]): RawPoint {
    const [first] = points;
    if (points.length === 1) return first;
    const votes = votesOf(points);
    const split = Object.keys(votes).length > 1;
    const majority = majorityOf(votes);
    if (majority === null) {
        return { ...plainPoint(first), unstable: true, votes };
    }
    const quoted = points.find(
        point => point.status === majority && point.quote !== null,
    );
    return {
        code: first.code,
        status: majority,
        quote: quoted?.quote ?? null,
        startSec: quoted?.startSec ?? null,
        endSec: quoted?.endSec ?? null,
        ...(split ? { votes } : {}),
    };
}

/**
 * Ответы попыток одного места → один ответ. `answers` — разобранные ответы
 * попыток по порядку (попытки без ответа сюда не попадают). Нет ответов —
 * null; один — он сам; два и больше — по каждому пункту большинством.
 * Пункт, которого нет в ответе попытки, она не голосует. Спирали — из
 * первого ответа.
 */
export function voteMethodologyAnswers(
    answers: readonly MethodologyPassRaw[],
): MethodologyPassRaw | null {
    const [first] = answers;
    if (first === undefined) return null;
    if (answers.length === 1) return first;
    const codes = [
        ...new Set(
            answers.flatMap(answer =>
                answer.checkpoints.map(item => item.code),
            ),
        ),
    ];
    return {
        checkpoints: codes.map(code =>
            votedPoint(
                answers.flatMap(answer =>
                    answer.checkpoints.filter(item => item.code === code),
                ),
            ),
        ),
        spirals: first.spirals,
    };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Признаки сведённого ответа у пункта сохранённого или склеенного ответа
 * прохода: `unstable: true` и голоса (целые ≥ 0 по статусам). Чужое —
 * отбрасывается; у ответа модели этих полей нет (строгая схема).
 */
export function voteFieldsOfRaw(
    item: Record<string, unknown>,
): CheckpointVoteFields {
    const votes: CheckpointVotes = {};
    if (isRecord(item.votes)) {
        for (const status of CHECKPOINT_STATUSES) {
            const count = item.votes[status];
            if (typeof count === 'number' && Number.isInteger(count)) {
                if (count >= 0) votes[status] = count;
            }
        }
    }
    return {
        ...(item.unstable === true ? { unstable: true as const } : {}),
        ...(Object.keys(votes).length > 0 ? { votes } : {}),
    };
}
