import { ETimeZone } from '@lib/shared/lib/date';
import {
    kpiTaskFactRowOf,
    positiveIntOf,
    taskRowsOfResponse,
} from '../lib/task-store-row.mapper';
import { rawTask } from './task-store.fixture';

const MSK = ETimeZone.EUROPE_MOSCOW;
/** Самый ранний срок хранилища — вместо срока с невозможным годом. */
const EARLIEST_DEADLINE = new Date('2000-01-01T00:00:00Z');

describe('kpiTaskFactRowOf (строка tasks.task.list → строка хранилища)', () => {
    it('даты со смещением → моменты UTC, номера — числа, статус — REAL_STATUS', () => {
        const row = kpiTaskFactRowOf(
            {
                ...rawTask(101, {
                    realStatus: '5',
                    closedDate: '2026-12-21T19:30:00+03:00',
                    changedDate: '2026-12-21T19:30:05+03:00',
                }),
            },
            MSK,
        );
        expect(row).toEqual({
            taskId: 101,
            groupId: 89,
            responsibleId: 12,
            status: 5,
            createdAt: new Date('2026-12-01T07:00:00Z'),
            deadlineAt: new Date('2026-12-20T15:00:00Z'),
            closedAt: new Date('2026-12-21T16:30:00Z'),
            changedAt: new Date('2026-12-21T16:30:05Z'),
        });
    });

    it('портал в другом поясе: момент со смещением не сдвигается поясом портала', () => {
        const row = kpiTaskFactRowOf(
            { ...rawTask(7, { deadline: '2026-12-20T18:00:00+07:00' }) },
            ETimeZone.ASIA_NOVOSIBIRSK,
        );
        expect(row?.deadlineAt).toEqual(new Date('2026-12-20T11:00:00Z'));
    });

    it('пустые срок и дата закрытия — null; нет группы и ответственного — null в поле', () => {
        const row = kpiTaskFactRowOf(
            {
                id: 5,
                groupId: '0',
                responsibleId: '',
                realStatus: 3,
                createdDate: '2026-12-01T10:00:00+03:00',
                deadline: '',
                closedDate: null,
                changedDate: '2026-12-01T10:00:00+03:00',
            },
            MSK,
        );
        expect(row).toEqual(
            expect.objectContaining({
                taskId: 5,
                groupId: null,
                responsibleId: null,
                status: 3,
                deadlineAt: null,
                closedAt: null,
            }),
        );
    });

    it.each([
        '0000-01-01T00:00:00+03:00',
        '0000-00-00T00:00:00+03:00',
        '0000-00-00 00:00:00',
        '-0001-11-30T00:00:00+02:30',
        '1899-12-30T00:00:00+02:30',
    ])(
        '«нулевая» дата %s: задача пишется — срок самый ранний, остальное пусто',
        zero => {
            const row = kpiTaskFactRowOf(
                {
                    ...rawTask(11, {
                        realStatus: '5',
                        createdDate: zero,
                        deadline: zero,
                        closedDate: zero,
                        changedDate: '2026-12-21T19:30:05+03:00',
                    }),
                },
                MSK,
            );
            expect(row).toEqual(
                expect.objectContaining({
                    taskId: 11,
                    status: 5,
                    createdAt: null,
                    deadlineAt: EARLIEST_DEADLINE,
                    closedAt: null,
                    changedAt: new Date('2026-12-21T16:30:05Z'),
                }),
            );
        },
    );

    it.each([
        '0003-12-21T10:59:17+03:00',
        '0007-02-27T14:29:17+03:00',
        '0203-12-08T16:27:17+03:00',
    ])(
        'срок с опечаткой в годе %s остаётся прошедшим, как в Битриксе',
        typo => {
            const row = kpiTaskFactRowOf(
                { ...rawTask(12), deadline: typo },
                MSK,
            );
            expect(row?.deadlineAt).toEqual(EARLIEST_DEADLINE);
        },
    );

    it.each([null, undefined, '', '  ', false])(
        'срок не указан (%p) — null, задача не просрочена',
        empty => {
            const row = kpiTaskFactRowOf(
                { ...rawTask(13), deadline: empty },
                MSK,
            );
            expect(row).not.toBeNull();
            expect(row?.deadlineAt).toBeNull();
        },
    );

    it('ВЕРХНИЕ ключи старых ответов читаются так же', () => {
        const row = kpiTaskFactRowOf(
            {
                ID: '9',
                GROUP_ID: '89',
                RESPONSIBLE_ID: '4',
                REAL_STATUS: '4',
                CREATED_DATE: '2026-12-01T10:00:00+03:00',
                DEADLINE: '2026-12-02T10:00:00+03:00',
                CLOSED_DATE: '2026-12-02T11:00:00+03:00',
                CHANGED_DATE: '2026-12-02T11:00:00+03:00',
            },
            MSK,
        );
        expect(row).toEqual(
            expect.objectContaining({
                taskId: 9,
                groupId: 89,
                responsibleId: 4,
                status: 4,
                closedAt: new Date('2026-12-02T08:00:00Z'),
            }),
        );
    });

    it('без id или без статуса — null (такую строку не записать)', () => {
        expect(kpiTaskFactRowOf({ ...rawTask(1), id: '0' }, MSK)).toBeNull();
        expect(
            kpiTaskFactRowOf({ ...rawTask(1), realStatus: 'x' }, MSK),
        ).toBeNull();
    });

    it('мета-статус «просрочена» (-1) не принимается за статус — берётся настоящий', () => {
        expect(
            kpiTaskFactRowOf(
                { ...rawTask(1), status: '-1', realStatus: '2' },
                MSK,
            )?.status,
        ).toBe(2);
    });

    it('positiveIntOf и строки ответа', () => {
        expect(positiveIntOf('42')).toBe(42);
        expect(positiveIntOf(' ')).toBeNull();
        expect(positiveIntOf(-3)).toBeNull();
        expect(positiveIntOf('1.5')).toBeNull();
        expect(
            taskRowsOfResponse({ result: { tasks: [{ id: 1 }, null] } }),
        ).toEqual([{ id: 1 }]);
        expect(taskRowsOfResponse(null)).toEqual([]);
    });
});
