/**
 * Фикстуры задач дня дайджеста: моменты по Москве (портал
 * garantservisvoronezh), кандидаты и события истории в виде, в каком их
 * отдают мапперы.
 */
import { ETimeZone } from '@lib/shared/lib/date';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import { digestTasksBounds } from '../lib/digest-tasks-bounds.util';
import type {
    DigestTaskCandidate,
    DigestTaskHistoryEvent,
    DigestTasksBounds,
} from '../types/digest-tasks.type';

export const TZ = ETimeZone.EUROPE_MOSCOW;

/** Момент по Москве: '2026-12-11T09:34:03' → мс. */
export const msk = (wall: string): number =>
    new Date(`${wall}+03:00`).valueOf();

/** Unix-секунды строкой — как DEADLINE в истории Битрикса. */
export const sec = (wall: string): string =>
    String(Math.round(msk(wall) / 1000));

/** Границы дня по Москве, начало рабочего дня 9:00. */
export const boundsOf = (date: string, now: string): DigestTasksBounds =>
    digestTasksBounds(date as IsoDate, TZ, 9, new Date(`${now}+03:00`));

export const candidate = (
    patch: Partial<DigestTaskCandidate> & { id: number },
): DigestTaskCandidate => ({
    responsibleId: 42,
    title: `Задача ${patch.id}`,
    createdAt: null,
    changedAt: null,
    deadlineAt: null,
    closedAt: null,
    closed: false,
    crm: [],
    ...patch,
});

export const deadlineEvent = (
    at: string,
    from: string | null,
    to: string | null,
    id: number | null = null,
): DigestTaskHistoryEvent => ({
    id,
    at: msk(at),
    field: 'DEADLINE',
    from,
    to,
});

export const statusEvent = (
    at: string,
    from: string,
    to: string,
    id: number | null = null,
): DigestTaskHistoryEvent => ({ id, at: msk(at), field: 'STATUS', from, to });

/**
 * Задача 829633 (реальная история): создана 04.12 12:51 со сроком 04.12
 * 13:51; 10.12 10:56 срок перенесён на 10.12 15:00; 11.12 09:34 — на 11.12
 * 15:00. События — в «случайном» порядке ответа.
 */
export const TASK_829633 = candidate({
    id: 829633,
    createdAt: msk('2026-12-04T12:51:03'),
    changedAt: msk('2026-12-11T09:34:03'),
    deadlineAt: 1796990400 * 1000,
});
export const HISTORY_829633: DigestTaskHistoryEvent[] = [
    deadlineEvent('2026-12-11T09:34:03', '1796904000', '1796990400'),
    deadlineEvent('2026-12-10T10:56:03', '1796381460', '1796904000'),
];
