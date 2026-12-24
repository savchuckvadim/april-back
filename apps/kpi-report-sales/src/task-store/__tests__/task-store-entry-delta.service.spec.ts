import { CALL_CLASS, getCallContext } from '@lib/core/call-context';
import type { KpiTaskStorePassResult } from '../lib/task-store-pass.types';
import type { KpiTaskStorePassOptions } from '../services/task-store-pass.service';
import { KpiTaskStoreEntryDeltaService } from '../services/task-store-entry-delta.service';
import { DOMAIN } from './task-store.fixture';

const DELTA_AT = new Date('2026-12-23T06:15:02Z');

const done: KpiTaskStorePassResult = {
    domain: DOMAIN,
    kind: 'delta',
    outcome: 'done',
    reason: null,
    deltaAt: DELTA_AT,
};

/** Проход, который завершится, когда тест скажет. */
const deferred = () => {
    let resolve: (value: KpiTaskStorePassResult) => void = () => undefined;
    const promise = new Promise<KpiTaskStorePassResult>(done => {
        resolve = done;
    });
    return { promise, resolve };
};

const setup = (run: () => Promise<KpiTaskStorePassResult>) => {
    const seen: { callClass?: string; options?: KpiTaskStorePassOptions } = {};
    const passes = {
        run: jest.fn(
            (
                _domain: string,
                _kind: string,
                options: KpiTaskStorePassOptions,
            ) => {
                seen.callClass = getCallContext().callClass;
                seen.options = options;
                return run();
            },
        ),
    };
    return {
        service: new KpiTaskStoreEntryDeltaService(passes as never),
        passes,
        seen,
    };
};

describe('KpiTaskStoreEntryDeltaService (короткая дочитка на входе)', () => {
    afterEach(() => jest.useRealTimers());

    it('удалась — ok и новая отметка delta_at; интерактив, без полосы, свой предел 20 страниц, замок ждёт только соседнюю дочитку', async () => {
        const { service, passes, seen } = setup(() => Promise.resolve(done));
        expect(await service.refresh(DOMAIN)).toEqual({
            ok: true,
            deltaAt: DELTA_AT,
            reason: null,
        });
        expect(passes.run).toHaveBeenCalledWith(
            DOMAIN,
            'delta',
            expect.anything(),
        );
        expect(seen.callClass).toBe(CALL_CLASS.interactive);
        expect(seen.options).toEqual({
            waitForLimit: false,
            entryPageCap: 20,
            lockWait: { waitMs: 12_000, pollMs: 250, whileHeldBy: ['delta'] },
        });
        expect(service.isRunning(DOMAIN)).toBe(false);
    });

    it('отчёт, дайджест и лист разом — один полёт на портал', async () => {
        const pass = deferred();
        const { service, passes } = setup(() => pass.promise);
        const report = service.refresh(DOMAIN);
        const digest = service.refresh(DOMAIN);
        expect(service.isRunning(DOMAIN)).toBe(true);
        pass.resolve(done);
        expect(await report).toEqual(await digest);
        expect(passes.run).toHaveBeenCalledTimes(1);
    });

    it('не уложилась в 15 с — «не удалось» с причиной; полёт доходит сам', async () => {
        jest.useFakeTimers();
        const pass = deferred();
        const { service } = setup(() => pass.promise);
        const waiting = service.refresh(DOMAIN);
        jest.advanceTimersByTime(15_000);
        expect(await waiting).toEqual({
            ok: false,
            deltaAt: null,
            reason: 'дочитка задач не уложилась в 15 с — досчитает сама',
        });
        expect(service.isRunning(DOMAIN)).toBe(true);
        pass.resolve(done);
        jest.useRealTimers();
        await new Promise(resolve => setImmediate(resolve));
        expect(service.isRunning(DOMAIN)).toBe(false);
    });

    it('замок занят перечиткой, нет полной загрузки — «не удалось» с причиной и прежним delta_at', async () => {
        const previous = new Date('2026-12-23T05:00:00Z');
        const { service } = setup(() =>
            Promise.resolve({
                ...done,
                outcome: 'locked',
                reason: 'замок хранилища задач занят: полная перечитка, идёт 120 с',
                deltaAt: previous,
            }),
        );
        expect(await service.refresh(DOMAIN)).toEqual({
            ok: false,
            deltaAt: previous,
            reason: 'замок хранилища задач занят: полная перечитка, идёт 120 с',
        });
    });

    it('неожиданное исключение — «не удалось», следующий вызов — новый полёт', async () => {
        let calls = 0;
        const { service } = setup(() => {
            calls += 1;
            return calls === 1
                ? Promise.reject(new Error('Redis недоступен'))
                : Promise.resolve(done);
        });
        expect(await service.refresh(DOMAIN)).toEqual({
            ok: false,
            deltaAt: null,
            reason: 'Redis недоступен',
        });
        expect((await service.refresh(DOMAIN)).ok).toBe(true);
    });
});
