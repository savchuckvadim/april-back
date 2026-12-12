/**
 * Классификация задачи для дня D дайджеста: колонки «С утра», «Хоть раз за
 * день», «Сейчас на день», «Закрыто за день» и их разбивки. Чистые функции
 * — без Битрикса; границы дня — в часовом поясе портала
 * (`DigestTasksBounds`: D0, T0 — начало рабочего дня, D1, «сейчас»).
 *
 * Правила (задание 2026-12-12, явные):
 *  - задача, закрытая до D0, не считается нигде;
 *  - СРОК НЕ ПЕРЕНОСЯТ В ПРОШЛОЕ: задача с текущим сроком раньше D0 или без
 *    срока историю не читает и в «С утра» / «Хоть раз» не попадает (она
 *    может быть только «Закрыто за день»);
 *  - «Хоть раз» считается по уже наступившим моментам дня: [D0, min(D1, сейчас)].
 */
import { KPI_DIGEST_TASK_UNCHANGED_MS } from '../constants/digest-tasks.const';
import type {
    KpiDigestTaskClosedKind,
    KpiDigestTaskEverKind,
    KpiDigestTaskNowKind,
} from '../constants/digest-tasks.const';
import type {
    DigestTaskCandidate,
    DigestTaskClass,
    DigestTaskSegment,
    DigestTasksBounds,
} from '../types/digest-tasks.type';
import { segmentAt } from './digest-task-line.util';

/** Срок внутри дня [D0, D1). */
export const isDeadlineInDay = (
    deadline: number | null,
    bounds: Pick<DigestTasksBounds, 'd0' | 'd1'>,
): boolean =>
    deadline !== null && deadline >= bounds.d0 && deadline < bounds.d1;

/** Закрыта до дня (или закрыта, а когда — неизвестно): не считается нигде. */
const closedBeforeDay = (task: DigestTaskCandidate, d0: number): boolean =>
    task.closed && (task.closedAt === null || task.closedAt < d0);

/**
 * Нужна ли история задачи, чтобы восстановить её день. Не нужна, если:
 * текущий срок раньше D0 или его нет (правило «срок не переносят в
 * прошлое»); задача закрыта до дня; задача не менялась с начала дня (срок и
 * статус весь день — текущие); задача создана в этот день и не менялась
 * после создания (изменена меньше чем через минуту).
 */
export function needsDigestTaskHistory(
    task: DigestTaskCandidate,
    d0: number,
): boolean {
    if (task.deadlineAt === null || task.deadlineAt < d0) return false;
    if (closedBeforeDay(task, d0)) return false;
    if (task.changedAt === null || task.changedAt < d0) return false;
    const createdInDay = task.createdAt !== null && task.createdAt >= d0;
    return !(
        createdInDay &&
        task.createdAt !== null &&
        task.changedAt - task.createdAt < KPI_DIGEST_TASK_UNCHANGED_MS
    );
}

/** Есть ли в окне [lo, hi) момент, когда задача открыта и её срок в дне. */
function inDayWithin(
    line: readonly DigestTaskSegment[],
    bounds: DigestTasksBounds,
    lo: number,
    hi: number,
): boolean {
    return line.some(
        segment =>
            segment.open &&
            isDeadlineInDay(segment.deadline, bounds) &&
            Math.max(segment.from, lo) < Math.min(segment.to, hi),
    );
}

const NOTHING: DigestTaskClass = {
    morning: false,
    morningNight: false,
    ever: false,
    everKind: null,
    movedAway: false,
    now: false,
    nowKind: null,
    closed: false,
    closedKind: null,
    deadlineAtStart: null,
};

/** Утро и «хоть раз» по линии задачи (только для отслеживаемых задач). */
function dayByLine(
    task: DigestTaskCandidate,
    line: readonly DigestTaskSegment[],
    bounds: DigestTasksBounds,
    tracked: boolean,
): Pick<
    DigestTaskClass,
    'morning' | 'morningNight' | 'ever' | 'everKind' | 'deadlineAtStart'
> {
    const { d0, t0, now } = bounds;
    const existedAtStart = task.createdAt === null || task.createdAt < t0;
    const atStart = now >= t0 && existedAtStart ? segmentAt(line, t0) : null;
    const deadlineAtStart = atStart?.open ? atStart.deadline : null;
    if (!tracked) {
        return {
            morning: false,
            morningNight: false,
            ever: false,
            everKind: null,
            deadlineAtStart,
        };
    }
    const morning =
        !!atStart && atStart.open && isDeadlineInDay(atStart.deadline, bounds);
    const horizon = Math.min(bounds.d1, now + 1);
    const ever = inDayWithin(line, bounds, d0, horizon);
    let everKind: KpiDigestTaskEverKind | null = null;
    if (ever) {
        if (morning) everKind = 'morning';
        else if (inDayWithin(line, bounds, t0, horizon)) {
            everKind =
                task.createdAt !== null && task.createdAt >= t0
                    ? 'addedCreated'
                    : 'addedMovedIn';
        } else everKind = 'beforeStart';
    }
    const morningNight =
        morning &&
        task.createdAt !== null &&
        task.createdAt >= d0 &&
        task.createdAt < t0;
    return { morning, morningNight, ever, everKind, deadlineAtStart };
}

/**
 * Колонки и разбивки задачи для дня.
 *
 * `line = null` — история была нужна, но не прочитана (предохранитель):
 * «С утра» и «Хоть раз» по задаче не считаются (числа занижены, а не
 * выдуманы), «Сейчас» и «Закрыто» — по текущему состоянию.
 */
export function classifyDigestTask(
    task: DigestTaskCandidate,
    line: readonly DigestTaskSegment[] | null,
    bounds: DigestTasksBounds,
): DigestTaskClass {
    const { d0, d1 } = bounds;
    if (closedBeforeDay(task, d0)) return { ...NOTHING };

    const tracked = task.deadlineAt !== null && task.deadlineAt >= d0;
    const byLine = line ? dayByLine(task, line, bounds, tracked) : NOTHING;

    const now = isDeadlineInDay(task.deadlineAt, bounds);
    let nowKind: KpiDigestTaskNowKind | null = null;
    if (now) {
        if (!task.closed) nowKind = 'open';
        else
            nowKind =
                (task.closedAt ?? d1) < d1 ? 'closedInDay' : 'closedLater';
    }

    const closed = task.closed && task.closedAt !== null && task.closedAt < d1;
    let closedKind: KpiDigestTaskClosedKind | null = null;
    if (closed) {
        if (task.deadlineAt === null) closedKind = 'noDeadline';
        else if (task.deadlineAt < d0) closedKind = 'overdue';
        else if (task.deadlineAt >= d1) closedKind = 'future';
        else closedKind = 'inDay';
    }

    return {
        morning: byLine.morning,
        morningNight: byLine.morningNight,
        ever: byLine.ever,
        everKind: byLine.everKind,
        movedAway: byLine.ever && !now,
        now,
        nowKind,
        closed,
        closedKind,
        deadlineAtStart: byLine.deadlineAtStart,
    };
}

/** Попала ли задача хоть в одну колонку дня. */
export const isDigestTaskCounted = (value: DigestTaskClass): boolean =>
    value.morning || value.ever || value.now || value.closed;
