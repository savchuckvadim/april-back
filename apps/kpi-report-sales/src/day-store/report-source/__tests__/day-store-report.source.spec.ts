import { Logger } from '@nestjs/common';
import { JobNames, QueueNames } from '@/modules/queue';
import { KPI_DAY_STORE_REREAD_JOB_OPTIONS } from '@lib/kpi-day-store';
import { DayStoreReportSource } from '../day-store-report.source';

const DOMAIN = 'april-garant.bitrix24.ru';
/** 14.12.2026 15:00 по Москве. */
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
    const dispatcher = { dispatch: jest.fn(() => Promise.resolve({})) };
    const source = new DayStoreReportSource(
        modes as never,
        gate as never,
        facts as never,
        calls as never,
        dispatcher as never,
    );
    return { source, modes, gate, facts, calls, dispatcher };
};

describe('DayStoreReportSource', () => {
    it('отчёт читает из хранилища только в режиме on; сбой чтения режима — из Битрикса', async () => {
        expect(await setup('on').source.isOn(DOMAIN)).toBe(true);
        expect(await setup('shadow').source.isOn(DOMAIN)).toBe(false);
        const broken = setup();
        broken.modes.mode.mockRejectedValue(new Error('база недоступна'));
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        expect(await broken.source.isOn(DOMAIN)).toBe(false);
        warn.mockRestore();
    });

    it('записи периода и «К исполнению» по дню плана; история 90 дней — только с колонками «К исполнению»', async () => {
        const { source, gate, facts } = setup();
        const result = await source.eventFacts({
            domain: DOMAIN,
            from: '2026-12-01',
            to: '2026-12-10',
            userIds: ['7', '', null, 'x', 8],
            dueActionCodes: ['plan', 'pound'],
            now: NOW,
        });
        expect(gate.prepare).toHaveBeenCalledWith({
            domain: DOMAIN,
            kind: 'events',
            from: '2026-12-01',
            to: '2026-12-10',
            historyDays: 90,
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

    it('любой сбой пути хранилища (ворота, замок, Prisma) — warn с причиной и null', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const { source, gate, calls } = setup();
        gate.prepare.mockRejectedValueOnce(
            new Error('замок: Redis недоступен'),
        );
        const query = {
            domain: DOMAIN,
            from: '2026-12-01',
            to: '2026-12-10',
            userIds: ['7'],
        };
        expect(
            await source.eventFacts({ ...query, dueActionCodes: null }),
        ).toBeNull();
        calls.sumByUsers.mockRejectedValueOnce(new Error('Prisma: таймаут'));
        expect(await source.callCounts(query)).toBeNull();
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('сбой хранилища: замок: Redis недоступен'),
        );
        warn.mockRestore();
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

    it('«Пересчитать»: перечитка джобой очереди хранилища — до сегодня, jobId по порталу, периоду и источнику', async () => {
        const { source, dispatcher } = setup();
        await source.requestReread(
            { domain: DOMAIN, from: '2026-12-10', to: '2026-12-31', now: NOW },
            'events',
        );
        expect(dispatcher.dispatch).toHaveBeenCalledWith(
            QueueNames.KPI_DAY_STORE,
            JobNames.KPI_DAY_STORE_TASK,
            expect.objectContaining({
                kind: 'range',
                domain: DOMAIN,
                from: '2026-12-10',
                to: '2026-12-14',
                reason: 'report',
                chain: [],
                sources: ['events'],
            }) as Record<string, unknown>,
            `kpi-day-store:report:${DOMAIN}:2026-12-10:2026-12-14:events`,
            KPI_DAY_STORE_REREAD_JOB_OPTIONS,
        );
    });

    it('«Пересчитать» длиннее 93 дней или целиком в будущем — перечитка не ставится; сбой постановки — warn', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const { source, dispatcher } = setup();
        await source.requestReread(
            { domain: DOMAIN, from: '2026-01-01', to: '2026-12-10', now: NOW },
            'calls',
        );
        await source.requestReread(
            { domain: DOMAIN, from: '2026-12-20', to: '2026-12-31', now: NOW },
            'calls',
        );
        expect(dispatcher.dispatch).not.toHaveBeenCalled();
        dispatcher.dispatch.mockRejectedValueOnce(
            new Error('Redis недоступен'),
        );
        await expect(
            source.requestReread(
                {
                    domain: DOMAIN,
                    from: '2026-12-10',
                    to: '2026-12-12',
                    now: NOW,
                },
                'calls',
            ),
        ).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining(
                'перечитка не поставлена — Redis недоступен',
            ),
        );
        warn.mockRestore();
    });
});
