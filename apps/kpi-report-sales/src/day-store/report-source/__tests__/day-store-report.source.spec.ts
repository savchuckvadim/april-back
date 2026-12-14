import { Logger } from '@nestjs/common';
import { DayStoreReportSource } from '../day-store-report.source';

const DOMAIN = 'april-garant.bitrix24.ru';
const NOW = new Date('2026-12-14T12:00:00Z');

const setup = (mode = 'on', ready = true) => {
    const modes = { mode: jest.fn(() => Promise.resolve(mode)) };
    const gate = {
        prepare: jest.fn(() =>
            Promise.resolve(
                ready
                    ? { ready: true as const, portalId: 1n }
                    : {
                          ready: false as const,
                          reason: 'не готово дней 1 (2026-12-05)',
                      },
            ),
        ),
    };
    const facts = {
        findByEventDays: jest.fn(() => Promise.resolve([{ elementId: 1 }])),
        findByPlanDays: jest.fn(() => Promise.resolve([{ elementId: 2 }])),
    };
    const calls = {
        sumByUsers: jest.fn(() =>
            Promise.resolve(new Map([[7, { callsAll: 3 }]])),
        ),
    };
    const source = new DayStoreReportSource(
        modes as never,
        gate as never,
        facts as never,
        calls as never,
    );
    return { source, gate, facts, calls };
};

describe('DayStoreReportSource', () => {
    it('отчёт читает из хранилища только в режиме on', async () => {
        expect(await setup('on').source.isOn(DOMAIN)).toBe(true);
        expect(await setup('shadow').source.isOn(DOMAIN)).toBe(false);
        expect(await setup('off').source.isOn(DOMAIN)).toBe(false);
    });

    it('записи периода и «К исполнению» по дню плана; история 90 дней — только с колонками «К исполнению»', async () => {
        const { source, gate, facts } = setup();
        const result = await source.eventFacts({
            domain: DOMAIN,
            from: '2026-12-01',
            to: '2026-12-10',
            userIds: ['7', '', null, 'x', 8],
            dueActionCodes: ['plan', 'pound'],
            forceRefresh: true,
            now: NOW,
        });
        expect(gate.prepare).toHaveBeenCalledWith({
            domain: DOMAIN,
            kind: 'events',
            from: '2026-12-01',
            to: '2026-12-10',
            historyDays: 90,
            forceRefresh: true,
            now: NOW,
        });
        const query = {
            portalId: 1n,
            from: '2026-12-01',
            to: '2026-12-10',
            responsibleIds: [7, 8],
        };
        expect(facts.findByEventDays).toHaveBeenCalledWith(query);
        expect(facts.findByPlanDays).toHaveBeenCalledWith(query, [
            'plan',
            'pound',
        ]);
        expect(result).toEqual({
            events: [{ elementId: 1 }],
            planned: [{ elementId: 2 }],
        });

        await source.eventFacts({
            domain: DOMAIN,
            from: '2026-12-01',
            to: '2026-12-10',
            userIds: ['7'],
            dueActionCodes: null,
        });
        expect(gate.prepare).toHaveBeenLastCalledWith(
            expect.objectContaining({ historyDays: 0, forceRefresh: false }),
        );
        expect(facts.findByPlanDays).toHaveBeenCalledTimes(1);
    });

    it('хранилищу нельзя верить — null и строка в журнал «почему», база не читается', async () => {
        const log = jest
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined);
        const { source, facts, calls } = setup('on', false);
        const query = {
            domain: DOMAIN,
            from: '2026-12-01',
            to: '2026-12-10',
            userIds: ['7'],
        };
        expect(
            await source.eventFacts({ ...query, dueActionCodes: null }),
        ).toBeNull();
        expect(await source.callCounts(query)).toBeNull();
        expect(facts.findByEventDays).not.toHaveBeenCalled();
        expect(calls.sumByUsers).not.toHaveBeenCalled();
        expect(log).toHaveBeenCalledWith(
            expect.stringContaining('считаем из Битрикса — не готово дней 1'),
        );
        log.mockRestore();
    });

    it('телефония: суммы по сотрудникам из часов хранилища', async () => {
        const { source, gate, calls } = setup();
        const result = await source.callCounts({
            domain: DOMAIN,
            from: '2026-12-01',
            to: '2026-12-14',
            userIds: ['7'],
            now: NOW,
        });
        expect(gate.prepare).toHaveBeenCalledWith(
            expect.objectContaining({ kind: 'calls', historyDays: 0 }),
        );
        expect(calls.sumByUsers).toHaveBeenCalledWith({
            portalId: 1n,
            from: '2026-12-01',
            to: '2026-12-14',
            userIds: [7],
        });
        expect(result?.get(7)).toEqual({ callsAll: 3 });
    });
});
