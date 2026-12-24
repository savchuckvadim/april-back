import {
    factQueryWhere,
    rangeWhere,
} from '../repositories/kpi-task-fact.where';

const D0 = new Date('2026-12-22T05:00:00Z');
const D1 = new Date('2026-12-23T05:00:00Z');
const OPEN = { status: { notIn: [4, 5] } };
const CLOSED = { status: { in: [4, 5] } };

describe('rangeWhere: границы выборки → условие строки', () => {
    it('срок в периоде: >= начала и < конца', () => {
        expect(rangeWhere({ deadlineFrom: D0, deadlineTo: D1 })).toEqual({
            deadlineAt: { gte: D0, lt: D1 },
        });
    });

    it('задачи дня дайджеста: те же четыре выборки, что фильтры Битрикса', () => {
        // Q1 — срок в дне, создана до конца дня.
        expect(
            rangeWhere({ deadlineFrom: D0, deadlineTo: D1, createdTo: D1 }),
        ).toEqual({
            deadlineAt: { gte: D0, lt: D1 },
            taskCreatedAt: { lt: D1 },
        });
        // Q2a — закрыта в дне (любой срок).
        expect(rangeWhere({ closedFrom: D0, closedTo: D1 })).toEqual({
            closedAt: { gte: D0, lt: D1 },
        });
        // Q3 — открыта, срок после дня, изменена с начала дня, создана до конца.
        expect(
            rangeWhere({
                openOnly: true,
                deadlineFrom: D1,
                changedFrom: D0,
                createdTo: D1,
            }),
        ).toEqual({
            deadlineAt: { gte: D1 },
            taskCreatedAt: { lt: D1 },
            changedAt: { gte: D0 },
            AND: [OPEN],
        });
        // Q2b — у прошедшего дня: закрыта после дня, срок после дня.
        expect(
            rangeWhere({ closedFrom: D1, deadlineFrom: D1, createdTo: D1 }),
        ).toEqual({
            deadlineAt: { gte: D1 },
            closedAt: { gte: D1 },
            taskCreatedAt: { lt: D1 },
        });
    });

    it('«просрочено на конец дня»: открытые со сроком раньше конца и закрытые после конца', () => {
        expect(
            rangeWhere({ openOnly: true, deadlineTo: D1, createdTo: D1 }),
        ).toEqual({
            deadlineAt: { lt: D1 },
            taskCreatedAt: { lt: D1 },
            AND: [OPEN],
        });
        expect(
            rangeWhere({
                closedOnly: true,
                closedFrom: D1,
                deadlineTo: D1,
                createdTo: D1,
            }),
        ).toEqual({
            deadlineAt: { lt: D1 },
            closedAt: { gte: D1 },
            taskCreatedAt: { lt: D1 },
            AND: [CLOSED],
        });
    });

    it('пустые границы — без условий; «открытые» и «закрытые» сразу — оба условия', () => {
        expect(rangeWhere({})).toEqual({});
        expect(rangeWhere({ openOnly: true, closedOnly: true })).toEqual({
            AND: [OPEN, CLOSED],
        });
    });
});

describe('factQueryWhere: выборка потребителя', () => {
    it('портал, группа, ответственные без повторов, выборки через ИЛИ', () => {
        expect(
            factQueryWhere({
                portalId: 3n,
                groupId: 89,
                responsibleIds: [7, 9, 7],
                ranges: [{ deadlineFrom: D0 }, { closedFrom: D0 }],
            }),
        ).toEqual({
            portalId: 3n,
            groupId: 89,
            responsibleId: { in: [7, 9] },
            OR: [{ deadlineAt: { gte: D0 } }, { closedAt: { gte: D0 } }],
        });
    });

    it('ответственные не заданы — все (прогрев истории)', () => {
        expect(
            factQueryWhere({
                portalId: 3n,
                groupId: 89,
                ranges: [{ changedFrom: D0, deadlineFrom: D0 }],
            }),
        ).toEqual({
            portalId: 3n,
            groupId: 89,
            OR: [{ deadlineAt: { gte: D0 }, changedAt: { gte: D0 } }],
        });
    });

    it('нет выборок или пустой список ответственных — null (запрос не нужен)', () => {
        expect(
            factQueryWhere({ portalId: 3n, groupId: 89, ranges: [] }),
        ).toBeNull();
        expect(
            factQueryWhere({
                portalId: 3n,
                groupId: 89,
                responsibleIds: [],
                ranges: [{ openOnly: true }],
            }),
        ).toBeNull();
    });
});
