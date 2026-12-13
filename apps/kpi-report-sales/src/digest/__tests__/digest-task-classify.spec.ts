import {
    classifyDigestTask,
    isDigestTaskCounted,
    needsDigestTaskHistory,
} from '../lib/digest-task-classify.util';
import {
    buildDigestTaskLine,
    historyDeadlineOf,
} from '../lib/digest-task-line.util';
import type {
    DigestTaskCandidate,
    DigestTaskHistoryEvent,
    DigestTasksBounds,
} from '../types/digest-tasks.type';
import {
    boundsOf,
    candidate,
    deadlineEvent,
    HISTORY_829633,
    msk,
    sec,
    statusEvent,
    TASK_829633,
} from './digest-tasks.fixture';

/** Прошедший день 11.12 (подсчёт утром 12.12), начало рабочего дня 9:00. */
const DAY_11 = boundsOf('2026-12-11', '2026-12-12T10:00:00');

const classify = (
    task: DigestTaskCandidate,
    events: DigestTaskHistoryEvent[] | null,
    bounds: DigestTasksBounds = DAY_11,
) => classifyDigestTask(task, buildDigestTaskLine(task, events), bounds);

describe('линия срока и статуса задачи', () => {
    it('срок из истории: unix-секунды строкой; пусто, 0 и мусор — срок снят', () => {
        expect(historyDeadlineOf('1796990400')).toBe(1796990400 * 1000);
        expect(historyDeadlineOf('')).toBeNull();
        expect(historyDeadlineOf(null)).toBeNull();
        expect(historyDeadlineOf('0')).toBeNull();
        expect(historyDeadlineOf('мусор')).toBeNull();
    });

    it('829633: события в любом порядке, начальный срок — from самого раннего DEADLINE', () => {
        const line = buildDigestTaskLine(TASK_829633, HISTORY_829633);

        expect(line).toEqual([
            {
                from: msk('2026-12-04T12:51:03'),
                to: msk('2026-12-10T10:56:03'),
                deadline: 1796381460 * 1000,
                open: true,
            },
            {
                from: msk('2026-12-10T10:56:03'),
                to: msk('2026-12-11T09:34:03'),
                deadline: 1796904000 * 1000,
                open: true,
            },
            {
                from: msk('2026-12-11T09:34:03'),
                to: Number.POSITIVE_INFINITY,
                deadline: 1796990400 * 1000,
                open: true,
            },
        ]);
    });

    it('истории нет: закрытая задача открыта до момента закрытия, срок — текущий', () => {
        const task = candidate({
            id: 1,
            createdAt: msk('2026-12-10T12:00:00'),
            deadlineAt: msk('2026-12-11T12:00:00'),
            closed: true,
            closedAt: msk('2026-12-11T11:00:00'),
        });

        expect(buildDigestTaskLine(task, null)).toEqual([
            {
                from: msk('2026-12-10T12:00:00'),
                to: msk('2026-12-11T11:00:00'),
                deadline: msk('2026-12-11T12:00:00'),
                open: true,
            },
            {
                from: msk('2026-12-11T11:00:00'),
                to: Number.POSITIVE_INFINITY,
                deadline: msk('2026-12-11T12:00:00'),
                open: false,
            },
        ]);
    });

    it('при равном времени события упорядочиваются по id, хвост — текущее состояние задачи', () => {
        const task = candidate({
            id: 2,
            createdAt: msk('2026-12-11T08:00:00'),
            deadlineAt: msk('2026-12-11T18:00:00'),
        });
        const line = buildDigestTaskLine(task, [
            deadlineEvent(
                '2026-12-11T10:00:00',
                sec('2026-12-11T15:00:00'),
                sec('2026-12-11T18:00:00'),
                12,
            ),
            deadlineEvent(
                '2026-12-11T10:00:00',
                sec('2026-12-11T12:00:00'),
                sec('2026-12-11T15:00:00'),
                11,
            ),
        ]);

        expect(line.map(segment => segment.deadline)).toEqual([
            msk('2026-12-11T12:00:00'),
            msk('2026-12-11T18:00:00'),
        ]);
    });
});

describe('классификация задачи для дня', () => {
    it('829633 за 11.12: в начале дня срок был вчера, перенесена в день в 09:34 — «добавлена после начала»', () => {
        const value = classify(TASK_829633, HISTORY_829633);

        expect(value).toMatchObject({
            morning: false,
            ever: true,
            everKind: 'addedMovedIn',
            movedAway: false,
            now: true,
            nowKind: 'open',
            closed: false,
            deadlineAtStart: 1796904000 * 1000,
        });
    });

    it('829633 за 10.12: попала в день в 10:56 и уехала на 11.12 — «хоть раз» и «уехала», не «сейчас»', () => {
        const value = classify(
            TASK_829633,
            HISTORY_829633,
            boundsOf('2026-12-10', '2026-12-12T10:00:00'),
        );

        expect(value).toMatchObject({
            morning: false,
            ever: true,
            everKind: 'addedMovedIn',
            movedAway: true,
            now: false,
            nowKind: null,
        });
    });

    it('829633 за 04.12: создана в 12:51 со сроком в тот же день — «создана после начала»', () => {
        const value = classify(
            TASK_829633,
            HISTORY_829633,
            boundsOf('2026-12-04', '2026-12-12T10:00:00'),
        );

        expect(value.everKind).toBe('addedCreated');
        expect(value.movedAway).toBe(true);
    });

    it('817903: закрыта 26.11 со сроком 11.12 — закрыта до дня, не считается нигде', () => {
        const task = candidate({
            id: 817903,
            createdAt: msk('2026-11-20T10:00:00'),
            changedAt: msk('2026-11-26T15:00:00'),
            deadlineAt: msk('2026-12-11T12:00:00'),
            closed: true,
            closedAt: msk('2026-11-26T15:00:00'),
        });

        expect(needsDigestTaskHistory(task, DAY_11.d0)).toBe(false);
        expect(isDigestTaskCounted(classify(task, null))).toBe(false);
    });

    it('ночная заявка 03:36 со сроком 10:00, закрыта в 10:20 — «с утра», «ночью», закрыта в день', () => {
        const task = candidate({
            id: 3,
            createdAt: msk('2026-12-11T03:36:00'),
            changedAt: msk('2026-12-11T10:20:00'),
            deadlineAt: msk('2026-12-11T10:00:00'),
            closed: true,
            closedAt: msk('2026-12-11T10:20:00'),
        });

        expect(needsDigestTaskHistory(task, DAY_11.d0)).toBe(true);
        expect(
            classify(task, [statusEvent('2026-12-11T10:20:00', '2', '5')]),
        ).toMatchObject({
            morning: true,
            morningNight: true,
            ever: true,
            everKind: 'morning',
            now: true,
            nowKind: 'closedInDay',
            closed: true,
            closedKind: 'inDay',
            deadlineAtStart: msk('2026-12-11T10:00:00'),
        });
    });

    it('массовая раздача 13:00 со сроком +9 минут, не менялась — без истории, «создана после начала»', () => {
        const task = candidate({
            id: 4,
            createdAt: msk('2026-12-11T13:00:00'),
            changedAt: msk('2026-12-11T13:00:02'),
            deadlineAt: msk('2026-12-11T13:09:00'),
        });

        expect(needsDigestTaskHistory(task, DAY_11.d0)).toBe(false);
        expect(classify(task, null)).toMatchObject({
            morning: false,
            ever: true,
            everKind: 'addedCreated',
            now: true,
            nowKind: 'open',
            deadlineAtStart: null,
        });
    });

    it('перенос с дня на завтра в 11:00 — «с утра», «хоть раз», «уехала», не «сейчас»', () => {
        const task = candidate({
            id: 5,
            createdAt: msk('2026-12-10T15:00:00'),
            changedAt: msk('2026-12-11T11:00:00'),
            deadlineAt: msk('2026-12-12T12:00:00'),
        });

        expect(
            classify(task, [
                deadlineEvent(
                    '2026-12-11T11:00:00',
                    sec('2026-12-11T12:00:00'),
                    sec('2026-12-12T12:00:00'),
                ),
            ]),
        ).toMatchObject({
            morning: true,
            ever: true,
            everKind: 'morning',
            movedAway: true,
            now: false,
        });
    });

    it('перенос со вчера на сегодня после начала дня — не «с утра», «добавлена после начала»', () => {
        const task = candidate({
            id: 6,
            createdAt: msk('2026-12-09T10:00:00'),
            changedAt: msk('2026-12-11T10:00:00'),
            deadlineAt: msk('2026-12-11T15:00:00'),
        });

        expect(
            classify(task, [
                deadlineEvent(
                    '2026-12-11T10:00:00',
                    sec('2026-12-10T18:00:00'),
                    sec('2026-12-11T15:00:00'),
                ),
            ]),
        ).toMatchObject({
            morning: false,
            everKind: 'addedMovedIn',
            now: true,
            deadlineAtStart: msk('2026-12-10T18:00:00'),
        });
    });

    it('переоткрыта в 11:00 после закрытия накануне — в день попала после начала', () => {
        const task = candidate({
            id: 7,
            createdAt: msk('2026-12-09T10:00:00'),
            changedAt: msk('2026-12-11T11:00:00'),
            deadlineAt: msk('2026-12-11T12:00:00'),
        });
        const value = classify(task, [
            statusEvent('2026-12-10T18:00:00', '2', '5'),
            statusEvent('2026-12-11T11:00:00', '5', '2'),
        ]);

        expect(value).toMatchObject({
            morning: false,
            ever: true,
            everKind: 'addedMovedIn',
            now: true,
            nowKind: 'open',
            closed: false,
            deadlineAtStart: null,
        });
    });

    it('закрыта и переоткрыта в тот же день — «с утра», сейчас открыта, не «закрыто за день»', () => {
        const task = candidate({
            id: 8,
            createdAt: msk('2026-12-10T10:00:00'),
            changedAt: msk('2026-12-11T14:00:00'),
            deadlineAt: msk('2026-12-11T12:00:00'),
        });

        expect(
            classify(task, [
                statusEvent('2026-12-11T11:00:00', '2', '5'),
                statusEvent('2026-12-11T14:00:00', '5', '2'),
            ]),
        ).toMatchObject({
            morning: true,
            nowKind: 'open',
            closed: false,
        });
    });

    it('срок снят днём: без срока — не «с утра» и не «хоть раз» (историю не читаем)', () => {
        const task = candidate({
            id: 9,
            createdAt: msk('2026-12-10T10:00:00'),
            changedAt: msk('2026-12-11T12:00:00'),
            deadlineAt: null,
        });

        expect(needsDigestTaskHistory(task, DAY_11.d0)).toBe(false);
        expect(isDigestTaskCounted(classify(task, null))).toBe(false);
    });

    it('«Закрыто за день» по сроку: старый просроченный, на будущее, без срока', () => {
        const closedAt = msk('2026-12-11T16:00:00');
        const base = {
            createdAt: msk('2026-09-01T10:00:00'),
            closed: true,
            closedAt,
        };

        expect(
            classify(
                candidate({
                    id: 10,
                    ...base,
                    deadlineAt: msk('2026-09-19T12:00:00'),
                }),
                null,
            ),
        ).toMatchObject({ closed: true, closedKind: 'overdue', ever: false });
        expect(
            classify(
                candidate({
                    id: 11,
                    ...base,
                    deadlineAt: msk('2026-12-15T12:00:00'),
                }),
                null,
            ).closedKind,
        ).toBe('future');
        expect(
            classify(candidate({ id: 12, ...base, deadlineAt: null }), null)
                .closedKind,
        ).toBe('noDeadline');
    });

    it('сегодня до начала рабочего дня: «с утра» не определено, задачи дня — «до начала»', () => {
        const task = candidate({
            id: 13,
            createdAt: msk('2026-12-10T10:00:00'),
            deadlineAt: msk('2026-12-11T12:00:00'),
        });
        const value = classify(
            task,
            null,
            boundsOf('2026-12-11', '2026-12-11T08:00:00'),
        );

        expect(value).toMatchObject({
            morning: false,
            ever: true,
            everKind: 'beforeStart',
            now: true,
            deadlineAtStart: null,
        });
    });

    it('сегодня днём: закрыта сейчас позже дня невозможна — «сейчас» и закрыта в день', () => {
        const task = candidate({
            id: 14,
            createdAt: msk('2026-12-10T10:00:00'),
            changedAt: msk('2026-12-11T12:30:00'),
            deadlineAt: msk('2026-12-11T12:00:00'),
            closed: true,
            closedAt: msk('2026-12-11T12:30:00'),
        });

        expect(
            classify(task, null, boundsOf('2026-12-11', '2026-12-11T13:00:00')),
        ).toMatchObject({
            morning: true,
            nowKind: 'closedInDay',
            closed: true,
        });
    });

    it('закрыта позже дня: «сейчас на день» — «закрыта позже»', () => {
        const task = candidate({
            id: 15,
            createdAt: msk('2026-12-10T10:00:00'),
            deadlineAt: msk('2026-12-11T12:00:00'),
            closed: true,
            closedAt: msk('2026-12-12T09:30:00'),
        });

        expect(classify(task, null).nowKind).toBe('closedLater');
    });

    it('будущий день: «хоть раз» по ненаступившим моментам не считается, «сейчас» — по сроку', () => {
        const task = candidate({
            id: 16,
            createdAt: msk('2026-12-11T10:00:00'),
            deadlineAt: msk('2026-12-12T12:00:00'),
        });

        expect(
            classify(task, null, boundsOf('2026-12-12', '2026-12-11T15:00:00')),
        ).toMatchObject({ ever: false, now: true, morning: false });
    });

    it('история нужна, но не прочитана (предохранитель) — «с утра» и «хоть раз» не считаются', () => {
        const value = classifyDigestTask(TASK_829633, null, DAY_11);

        expect(value).toMatchObject({
            morning: false,
            ever: false,
            now: true,
            deadlineAtStart: null,
        });
    });
});

describe('нужна ли история задачи', () => {
    const d0 = DAY_11.d0;
    const base = {
        createdAt: msk('2026-12-10T10:00:00'),
        changedAt: msk('2026-12-11T10:00:00'),
        deadlineAt: msk('2026-12-11T12:00:00'),
    };

    it('менялась с начала дня, срок не раньше дня — нужна', () => {
        expect(needsDigestTaskHistory(candidate({ id: 1, ...base }), d0)).toBe(
            true,
        );
    });

    it('срок раньше дня или без срока — не нужна (срок не переносят в прошлое)', () => {
        expect(
            needsDigestTaskHistory(
                candidate({
                    id: 1,
                    ...base,
                    deadlineAt: msk('2026-12-10T12:00:00'),
                }),
                d0,
            ),
        ).toBe(false);
    });

    it('не менялась с начала дня — не нужна', () => {
        expect(
            needsDigestTaskHistory(
                candidate({
                    id: 1,
                    ...base,
                    changedAt: msk('2026-12-10T23:00:00'),
                }),
                d0,
            ),
        ).toBe(false);
    });

    it('создана в дне и изменена позже чем через минуту — нужна', () => {
        expect(
            needsDigestTaskHistory(
                candidate({
                    id: 1,
                    ...base,
                    createdAt: msk('2026-12-11T09:00:00'),
                    changedAt: msk('2026-12-11T09:01:30'),
                }),
                d0,
            ),
        ).toBe(true);
    });
});
