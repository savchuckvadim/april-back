import { Logger } from '@nestjs/common';
import type { DayStoreGateResult } from '../day-store-gate-early';
import { DayStoreReportSource } from '../day-store-report.source';

const DOMAIN = 'april-garant.bitrix24.ru';
/** 14.12.2026 15:00 по Москве. */
const NOW = new Date('2026-12-14T12:00:00Z');

const setup = (mode = 'on', ready = true) => {
    const modes = { mode: jest.fn(() => Promise.resolve(mode)) };
    const gate = {
        prepare: jest.fn(
            (): Promise<DayStoreGateResult> =>
                Promise.resolve(
                    ready
                        ? { ready: true, portalId: 1n }
                        : {
                              ready: false,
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
        findDayHours: jest.fn(() =>
            Promise.resolve([{ day: '2026-12-14', hour: 10, userId: 7 }]),
        ),
    };
    const rereads = {
        request: jest.fn(() => Promise.resolve()),
        inProgress: jest.fn(() => Promise.resolve(false)),
    };
    const source = new DayStoreReportSource(
        modes as never,
        gate as never,
        facts as never,
        calls as never,
        rereads as never,
    );
    return { source, modes, gate, facts, calls, rereads };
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
            // Без явного выбора очереди ждём коротко (HTTP).
            wait: 'short',
            onReason: expect.any(Function) as unknown,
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

    it('период готов, истории до него нет — события из базы, «К исполнению» — null (из Битрикса) и строка журнала с днями', async () => {
        const log = jest
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined);
        const { source, gate, facts } = setup();
        gate.prepare.mockResolvedValue({
            ready: true,
            portalId: 1n,
            unreadyHistory: [
                '2026-09-02',
                '2026-09-03',
                '2026-09-04',
                '2026-09-05',
            ],
        });
        const result = await source.eventFacts({
            domain: DOMAIN,
            from: '2026-12-01',
            to: '2026-12-10',
            userIds: [7],
            dueActionCodes: ['plan', 'pound'],
            now: NOW,
        });
        expect(result).toEqual({ events: [{ elementId: 1 }], planned: null });
        // Неполную историю не читаем: её число было бы заниженным.
        expect(facts.findByPlanDays).not.toHaveBeenCalled();
        const lines = log.mock.calls.map(call => String(call[0]));
        expect(lines[0]).toBe(
            `[day-store report] ${DOMAIN} events 2026-12-01…2026-12-10: события из хранилища, «К исполнению» из Битрикса — нет готовых дней до периода: 4 (2026-09-02, 2026-09-03, 2026-09-04, …)`,
        );
        log.mockRestore();
    });

    it('«К исполнению» выключено — историю у ворот не просим, записей плана нет', async () => {
        const { source, gate, facts } = setup();
        const result = await source.eventFacts({
            domain: DOMAIN,
            from: '2026-12-01',
            to: '2026-12-10',
            userIds: [7],
            dueActionCodes: null,
            now: NOW,
        });
        expect(gate.prepare).toHaveBeenCalledWith(
            expect.objectContaining({ historyDays: 0 }),
        );
        expect(facts.findByPlanDays).not.toHaveBeenCalled();
        expect(result).toEqual({ events: [{ elementId: 1 }], planned: [] });
    });

    it('topUpWait: long (обработчик очереди) доходит до ворот', async () => {
        const { source, gate } = setup();
        await source.eventFacts({
            domain: DOMAIN,
            from: '2026-12-01',
            to: '2026-12-10',
            userIds: [7],
            dueActionCodes: null,
            now: NOW,
            topUpWait: 'long',
        });
        expect(gate.prepare).toHaveBeenCalledWith(
            expect.objectContaining({ wait: 'long' }),
        );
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

    it('посчитано из хранилища — одна строка info с тем же тегом: портал, кто спрашивает, период, мс', async () => {
        const log = jest
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined);
        const { source } = setup();
        const query = {
            domain: DOMAIN,
            from: '2026-12-01',
            to: '2026-12-10',
            userIds: ['7'],
            now: NOW,
        };
        await source.eventFacts({ ...query, dueActionCodes: null });
        await source.callCounts(query);
        await source.callCounts({ ...query, label: 'airtime' });
        const lines = log.mock.calls.map(call => String(call[0]));
        const pattern = (label: string): RegExp =>
            new RegExp(
                `^\\[day-store report\\] ${DOMAIN} ${label} 2026-12-01…2026-12-10: из хранилища за \\d+ мс$`,
            );
        expect(lines).toHaveLength(3);
        expect(lines[0]).toMatch(pattern('events'));
        expect(lines[1]).toMatch(pattern('calls'));
        expect(lines[2]).toMatch(pattern('airtime'));
        log.mockRestore();
    });

    it('строка «из хранилища» не пишется, когда считаем из Битрикса', async () => {
        const log = jest
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined);
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const notReady = setup('on', false);
        const query = {
            domain: DOMAIN,
            from: '2026-12-01',
            to: '2026-12-10',
            userIds: ['7'],
            label: 'airtime' as const,
        };
        await notReady.source.callCounts(query);
        const broken = setup();
        broken.calls.sumByUsers.mockRejectedValueOnce(new Error('таймаут'));
        await broken.source.callCounts(query);
        const lines = [...log.mock.calls, ...warn.mock.calls].map(call =>
            String(call[0]),
        );
        expect(lines.some(line => line.includes('из хранилища за'))).toBe(
            false,
        );
        // Метка вызывающего — и в строках «считаем из Битрикса».
        expect(lines).toHaveLength(2);
        expect(lines[0]).toContain(
            `${DOMAIN} airtime 2026-12-01…2026-12-10: считаем из Битрикса — не готово`,
        );
        expect(lines[1]).toContain(
            `${DOMAIN} airtime 2026-12-01…2026-12-10: считаем из Битрикса — сбой хранилища: таймаут`,
        );
        log.mockRestore();
        warn.mockRestore();
    });

    it('«Пересчитать» и «идёт перечитка» — планировщику перечитки', async () => {
        const { source, rereads } = setup();
        rereads.inProgress.mockResolvedValue(true);
        const query = {
            domain: DOMAIN,
            from: '2026-12-10',
            to: '2026-12-31',
            now: NOW,
        };
        await source.requestReread(query, 'events');
        expect(rereads.request).toHaveBeenCalledWith(query, 'events');
        await expect(source.rereading(query, 'calls')).resolves.toBe(true);
        expect(rereads.inProgress).toHaveBeenCalledWith(query, 'calls');
    });

    it('идёт перечитка по «Пересчитать» — записи и звонки из Битрикса, ворота не спрашиваются', async () => {
        const log = jest
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined);
        const { source, gate, rereads } = setup();
        rereads.inProgress.mockResolvedValue(true);
        const query = {
            domain: DOMAIN,
            from: '2026-12-01',
            to: '2026-12-10',
            userIds: [7],
            now: NOW,
        };

        expect(
            await source.eventFacts({ ...query, dueActionCodes: null }),
        ).toBeNull();
        expect(await source.callCounts(query)).toBeNull();

        expect(gate.prepare).not.toHaveBeenCalled();
        expect(rereads.inProgress).toHaveBeenCalledWith(
            expect.objectContaining({ domain: DOMAIN, from: '2026-12-01' }),
            'events',
        );
        expect(rereads.inProgress).toHaveBeenCalledWith(
            expect.objectContaining({ domain: DOMAIN, from: '2026-12-01' }),
            'calls',
        );
        expect(log).toHaveBeenCalledWith(
            `[day-store report] ${DOMAIN} calls 2026-12-01…2026-12-10: считаем из Битрикса — идёт перечитка по «Пересчитать»`,
        );
        log.mockRestore();
    });

    describe('дайджест дня: часы телефонии по всем сотрудникам', () => {
        const query = {
            domain: DOMAIN,
            day: '2026-12-14',
            now: NOW,
            label: 'digest' as const,
        };

        it('те же ворота, что у телефонии отчёта (один день, без истории) — часы дня из базы и строка «из хранилища»', async () => {
            const log = jest
                .spyOn(Logger.prototype, 'log')
                .mockImplementation(() => undefined);
            const { source, gate, calls } = setup();

            const hours = await source.callHoursOfDay(query);

            expect(gate.prepare).toHaveBeenCalledWith({
                domain: DOMAIN,
                kind: 'calls',
                from: '2026-12-14',
                to: '2026-12-14',
                historyDays: 0,
                now: NOW,
                // Дайджест ждёт дочитку коротко.
                wait: 'short',
                onReason: expect.any(Function) as unknown,
            });
            expect(calls.findDayHours).toHaveBeenCalledWith(1n, '2026-12-14');
            expect(hours).toEqual([{ day: '2026-12-14', hour: 10, userId: 7 }]);
            expect(String(log.mock.calls[0][0])).toMatch(
                new RegExp(
                    `^\\[day-store report\\] ${DOMAIN} digest 2026-12-14…2026-12-14: из хранилища за \\d+ мс$`,
                ),
            );
            log.mockRestore();
        });

        it('день не покрыт или дочитка не свежая — null и причина в журнал, база не читается', async () => {
            const log = jest
                .spyOn(Logger.prototype, 'log')
                .mockImplementation(() => undefined);
            const { source, calls } = setup('on', false);

            expect(await source.callHoursOfDay(query)).toBeNull();

            expect(calls.findDayHours).not.toHaveBeenCalled();
            expect(log).toHaveBeenCalledWith(
                `[day-store report] ${DOMAIN} digest 2026-12-14…2026-12-14: считаем из Битрикса — не готово дней 1 (2026-12-05)`,
            );
            log.mockRestore();
        });

        it('идёт перечитка звонков или сбой базы — null', async () => {
            const log = jest
                .spyOn(Logger.prototype, 'log')
                .mockImplementation(() => undefined);
            const warn = jest
                .spyOn(Logger.prototype, 'warn')
                .mockImplementation(() => undefined);
            const rereading = setup();
            rereading.rereads.inProgress.mockResolvedValue(true);
            expect(await rereading.source.callHoursOfDay(query)).toBeNull();
            expect(rereading.rereads.inProgress).toHaveBeenCalledWith(
                expect.objectContaining({
                    from: '2026-12-14',
                    to: '2026-12-14',
                }),
                'calls',
            );
            expect(rereading.gate.prepare).not.toHaveBeenCalled();

            const broken = setup();
            broken.calls.findDayHours.mockRejectedValueOnce(
                new Error('Prisma: таймаут'),
            );
            expect(await broken.source.callHoursOfDay(query)).toBeNull();
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining('сбой хранилища: Prisma: таймаут'),
            );
            log.mockRestore();
            warn.mockRestore();
        });
    });
});
