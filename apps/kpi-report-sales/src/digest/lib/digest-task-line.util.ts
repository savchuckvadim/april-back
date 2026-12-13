/**
 * Линия срока и статуса задачи: отрезки [from, to) от создания задачи до
 * +∞ — какой был срок и открыта ли задача. Чистые функции — без Битрикса.
 *
 * Источники: текущее состояние задачи (`tasks.task.list`) и, если читалась,
 * её история (`tasks.task.history.list`, только DEADLINE и STATUS).
 */
import { EBXTaskStatus } from '@/modules/bitrix/domain/tasks/task/interface/task.interface';
import { REPORT_TASK_CLOSED_STATUSES } from '../../report';
import type {
    DigestTaskCandidate,
    DigestTaskHistoryEvent,
    DigestTaskSegment,
} from '../types/digest-tasks.type';

const DIGITS_RE = /^\d+$/;

/**
 * Срок из события истории DEADLINE: unix-секунды строкой (так отдаёт
 * Битрикс); на случай иного вида — дата, которую понимает Date. Пусто,
 * `0`, null или мусор — срок снят (null).
 */
export function historyDeadlineOf(raw: string | null): number | null {
    const value = (raw ?? '').trim();
    if (!value) return null;
    if (DIGITS_RE.test(value)) {
        const seconds = Number(value);
        return seconds > 0 ? seconds * 1000 : null;
    }
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
}

/** Открыт ли статус: всё, кроме «ждёт контроля» и «завершена». */
export const isOpenTaskStatus = (code: string | null): boolean =>
    !REPORT_TASK_CLOSED_STATUSES.includes((code ?? '').trim());

/**
 * События по времени; при равном времени — по id события (порядок ответа
 * Битрикс не гарантирует), без id — в порядке ответа.
 */
export function sortHistoryEvents(
    events: readonly DigestTaskHistoryEvent[],
): DigestTaskHistoryEvent[] {
    return [...events].sort(
        (a, b) =>
            a.at - b.at ||
            (a.id ?? Number.MAX_SAFE_INTEGER) -
                (b.id ?? Number.MAX_SAFE_INTEGER),
    );
}

/**
 * Линия задачи.
 *
 * - Начальный срок — `from` самого раннего события DEADLINE (событие NEW
 *   срока не содержит); событий срока нет — текущий срок.
 * - Начальный статус — `from` самого раннего события STATUS; событий
 *   статуса нет (истории нет или в ней нет смены статуса) — закрытая
 *   задача открыта до момента закрытия, открытая — открыта.
 * - Хвост после последнего события — ТЕКУЩЕЕ состояние задачи: при полной
 *   истории оно совпадает с последним событием, при расхождении правда за
 *   задачей.
 * - Начало линии — создание задачи (нет даты — с −∞); события до создания
 *   (расхождение часов) входят в начальное состояние.
 *
 * `events = null` — история не читалась: срок и статус весь день те же,
 * что сейчас (закрытая — открыта до момента закрытия).
 */
export function buildDigestTaskLine(
    task: DigestTaskCandidate,
    events: readonly DigestTaskHistoryEvent[] | null,
): DigestTaskSegment[] {
    const sorted = sortHistoryEvents(events ?? []);
    const firstDeadline = sorted.find(event => event.field === 'DEADLINE');
    const firstStatus = sorted.find(event => event.field === 'STATUS');

    const timeline = [...sorted];
    let open: boolean;
    if (firstStatus) {
        open = isOpenTaskStatus(firstStatus.from);
    } else if (task.closed && task.closedAt !== null) {
        open = true;
        timeline.push({
            id: null,
            at: task.closedAt,
            field: 'STATUS',
            from: null,
            to: EBXTaskStatus.COMPLETED,
        });
    } else {
        open = !task.closed;
    }
    let deadline = firstDeadline
        ? historyDeadlineOf(firstDeadline.from)
        : task.deadlineAt;

    const segments: DigestTaskSegment[] = [];
    let from = task.createdAt ?? Number.NEGATIVE_INFINITY;
    for (const event of sortHistoryEvents(timeline)) {
        if (event.at > from) {
            segments.push({ from, to: event.at, deadline, open });
            from = event.at;
        }
        if (event.field === 'DEADLINE') {
            deadline = historyDeadlineOf(event.to);
        } else {
            open = isOpenTaskStatus(event.to);
        }
    }
    segments.push({
        from,
        to: Number.POSITIVE_INFINITY,
        deadline: task.deadlineAt,
        open: !task.closed,
    });
    return mergeSegments(segments);
}

/** Соседние отрезки с одинаковым состоянием — в один. */
function mergeSegments(segments: DigestTaskSegment[]): DigestTaskSegment[] {
    const merged: DigestTaskSegment[] = [];
    for (const segment of segments) {
        const last = merged[merged.length - 1];
        if (
            last &&
            last.to === segment.from &&
            last.deadline === segment.deadline &&
            last.open === segment.open
        ) {
            last.to = segment.to;
        } else {
            merged.push({ ...segment });
        }
    }
    return merged;
}

/** Состояние линии в момент `at` (отрезок, содержащий момент); до создания — null. */
export function segmentAt(
    line: readonly DigestTaskSegment[],
    at: number,
): DigestTaskSegment | null {
    return line.find(segment => segment.from <= at && at < segment.to) ?? null;
}
