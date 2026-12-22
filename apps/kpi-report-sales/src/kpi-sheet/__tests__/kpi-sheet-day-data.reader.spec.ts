import type { KpiEventFactRecord } from '@lib/kpi-day-store';
import { KpiSheetDayDataReader } from '../rows/kpi-sheet-day-data.reader';
import type { KpiSheetPortalContext } from '../rows/kpi-sheet-context.reader';

const fact = (responsibleId: number, eventDay: string): KpiEventFactRecord => ({
    elementId: responsibleId * 1000 + Number(eventDay.slice(-2)),
    eventAt: `${eventDay} 10:00:00`,
    eventDay,
    planDay: null,
    responsibleId,
    eventType: 'presentation',
    eventAction: 'done',
    clientType: null,
    tags: [],
    companyId: null,
    leadId: null,
    dealId: null,
});

const CTX = {
    domain: 'alfacentr.bitrix24.ru',
    portalId: 1n,
    plansByDay: false,
    planCodes: [],
    plan: { dueColumns: [] },
    roster: [
        { ID: '7', NAME: 'Анна', LAST_NAME: '' },
        { ID: '8', NAME: 'Пётр', LAST_NAME: '' },
    ],
} as unknown as KpiSheetPortalContext;

describe('KpiSheetDayDataReader', () => {
    it('только ростер отделов продаж: посторонние ответственные записей не читаются и не получают звонков', async () => {
        const facts = {
            responsibleIdsOfDays: jest.fn(() => Promise.resolve([7, 9])),
            findByEventDays: jest.fn(() =>
                Promise.resolve([
                    fact(7, '2026-12-19'),
                    fact(9, '2026-12-20'),
                    fact(7, '2026-12-20'),
                    fact(7, '2026-12-20'),
                ]),
            ),
            findByPlanDays: jest.fn(() => Promise.resolve([])),
        };
        const callFacts = {
            sumByUsers: jest.fn(() => Promise.resolve(new Map())),
        };
        const values = { findRange: jest.fn(() => Promise.resolve(new Map())) };
        const reader = new KpiSheetDayDataReader(
            facts as never,
            callFacts as never,
            values as never,
            {} as never,
        );
        const result = await reader.read(CTX, {
            days: ['2026-12-19', '2026-12-20'],
            callDays: ['2026-12-20'],
            dueDays: [],
        });
        expect(facts.responsibleIdsOfDays).not.toHaveBeenCalled();
        expect(facts.findByEventDays).toHaveBeenCalledWith(
            expect.objectContaining({ responsibleIds: [7, 8] }),
        );
        expect(callFacts.sumByUsers).toHaveBeenCalledTimes(1);
        expect(callFacts.sumByUsers).toHaveBeenCalledWith({
            portalId: 1n,
            from: '2026-12-20',
            to: '2026-12-20',
            userIds: [7, 8],
        });
        expect(result.events.get('2026-12-20')).toHaveLength(3);
        expect(result.events.get('2026-12-19')).toHaveLength(1);
        expect(result.plans).toBeNull();
        expect(facts.findByPlanDays).not.toHaveBeenCalled();
    });
});
