import { Logger } from '@nestjs/common';
import type { DayStoreGateSettled } from '../day-store-gate-early';
import {
    DayStoreReportSource,
    type DayStoreEventsQuery,
} from '../day-store-report.source';

/**
 * Записи для отчёта по частям (1б): ранний ответ ворот — сначала записи на
 * момент последней удачной дочитки уходят слушателю, затем, когда ворота
 * решат, — те же записи заново из базы (или null — отчёт из Битрикса).
 */
const DOMAIN = 'april-garant.bitrix24.ru';
const NOW = new Date('2026-12-14T12:00:00Z');
const AS_OF = new Date('2026-12-14T11:29:00Z');

interface Deferred<T> {
    promise: Promise<T>;
    resolve(value: T): void;
}

const deferred = <T>(): Deferred<T> => {
    let resolve: (value: T) => void = () => undefined;
    const promise = new Promise<T>(onResolve => {
        resolve = onResolve;
    });
    return { promise, resolve };
};

const setup = (
    options: { rereading?: boolean; unreadyHistory?: string[] } = {},
) => {
    const settled = deferred<DayStoreGateSettled>();
    const gate = {
        prepare: jest.fn(() =>
            Promise.resolve({
                ready: true as const,
                portalId: 1n,
                provisional: { asOf: AS_OF, settled: settled.promise },
                ...(options.unreadyHistory
                    ? { unreadyHistory: options.unreadyHistory }
                    : {}),
            }),
        ),
    };
    let reads = 0;
    const facts = {
        findByEventDays: jest.fn(() =>
            Promise.resolve([{ elementId: ++reads }]),
        ),
        findByPlanDays: jest.fn(() => Promise.resolve([])),
    };
    const rereads = {
        request: jest.fn(() => Promise.resolve()),
        inProgress: jest.fn(() => Promise.resolve(options.rereading === true)),
    };
    const source = new DayStoreReportSource(
        { mode: jest.fn(() => Promise.resolve('on')) } as never,
        gate as never,
        facts as never,
        {} as never,
        rereads as never,
    );
    const onProvisional = jest.fn(() => Promise.resolve());
    const query = (
        overrides: Partial<DayStoreEventsQuery> = {},
    ): DayStoreEventsQuery => ({
        domain: DOMAIN,
        from: '2026-12-01',
        to: '2026-12-14',
        userIds: [7],
        dueActionCodes: null,
        now: NOW,
        topUpWait: 'long',
        onProvisional,
        ...overrides,
    });
    return { source, gate, facts, settled, onProvisional, query };
};

const flush = (): Promise<void> =>
    new Promise(resolve => setImmediate(resolve));

describe('DayStoreReportSource: ранний ответ отчёту по частям', () => {
    let log: jest.SpyInstance;
    let warn: jest.SpyInstance;
    beforeEach(() => {
        log = jest
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined);
        warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('слушателю — записи на момент последней удачной дочитки; после дочитки — записи заново из базы', async () => {
        const { source, gate, facts, settled, onProvisional, query } = setup();

        const pending = source.eventFacts(query());
        await flush();

        expect(gate.prepare).toHaveBeenCalledWith(
            expect.objectContaining({ wait: 'long', early: true }),
        );
        expect(onProvisional).toHaveBeenCalledWith(
            { events: [{ elementId: 1 }], planned: [] },
            AS_OF,
        );
        expect(facts.findByEventDays).toHaveBeenCalledTimes(1);

        settled.resolve({ ready: true, portalId: 1n });
        expect(await pending).toEqual({
            events: [{ elementId: 2 }],
            planned: [],
        });
        expect(facts.findByEventDays).toHaveBeenCalledTimes(2);
    });

    it('истории до периода нет — «К исполнению» null и в раннем ответе, и в итоге', async () => {
        const { source, facts, settled, onProvisional, query } = setup({
            unreadyHistory: ['2026-11-30'],
        });

        const pending = source.eventFacts(query({ dueActionCodes: ['plan'] }));
        await flush();
        expect(onProvisional).toHaveBeenCalledWith(
            { events: [{ elementId: 1 }], planned: null },
            AS_OF,
        );

        settled.resolve({ ready: true, portalId: 1n });
        expect(await pending).toEqual({
            events: [{ elementId: 2 }],
            planned: null,
        });
        expect(facts.findByPlanDays).not.toHaveBeenCalled();
    });

    it('после дочитки ей не верим — null (отчёт из Битрикса) с причиной в журнал', async () => {
        const { source, facts, settled, query } = setup();

        const pending = source.eventFacts(query());
        await flush();
        settled.resolve({
            ready: false,
            reason: 'дочитка не удалась: 2026-12-14 error',
        });

        expect(await pending).toBeNull();
        expect(facts.findByEventDays).toHaveBeenCalledTimes(1);
        expect(log).toHaveBeenCalledWith(
            expect.stringContaining(
                'считаем из Битрикса — дочитка не удалась: 2026-12-14 error',
            ),
        );
    });

    it('сбой слушателя — только в журнал: итог всё равно ждёт дочитку', async () => {
        const { source, settled, onProvisional, query } = setup();
        onProvisional.mockRejectedValueOnce(new Error('Redis недоступен'));

        const pending = source.eventFacts(query());
        await flush();
        settled.resolve({ ready: true, portalId: 1n });

        expect(await pending).toEqual({
            events: [{ elementId: 2 }],
            planned: [],
        });
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining(
                'предварительные цифры не отданы — Redis недоступен',
            ),
        );
    });

    it.each([
        ['HTTP (short)', { topUpWait: 'short' as const }],
        [
            'без слушателя (клиент без progressive)',
            { onProvisional: undefined },
        ],
    ])('%s — ворота без раннего ответа', async (_name, overrides) => {
        const { source, gate, settled, query } = setup();
        settled.resolve({ ready: true, portalId: 1n });

        await source.eventFacts(query(overrides));

        expect(gate.prepare).toHaveBeenCalledWith(
            expect.not.objectContaining({ early: true }),
        );
    });

    it('идёт перечитка по «Пересчитать» — как сейчас: null, ворота не спрашиваются, слушателю ничего', async () => {
        const { source, gate, onProvisional, query } = setup({
            rereading: true,
        });

        expect(await source.eventFacts(query())).toBeNull();
        expect(gate.prepare).not.toHaveBeenCalled();
        expect(onProvisional).not.toHaveBeenCalled();
    });
});
