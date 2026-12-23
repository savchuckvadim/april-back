import { Logger } from '@nestjs/common';
import { CALL_CLASS, getCallContext } from '@lib/core/call-context';
import type { KpiTaskStoreJob } from '@lib/kpi-task-store';
import type { KpiTaskStorePassResult } from '../lib/task-store-pass.types';
import type { KpiTaskStorePassOptions } from '../services/task-store-pass.service';
import { KpiTaskStoreJobRunner } from '../services/task-store-job.runner';
import { DOMAIN } from './task-store.fixture';

const DELTA: KpiTaskStoreJob = {
    kind: 'delta',
    domain: DOMAIN,
    trigger: 'schedule',
    slot: '2026-12-23T06:15',
};
const NIGHT: KpiTaskStoreJob = {
    kind: 'open-reload',
    domain: DOMAIN,
    trigger: 'nightly',
    slot: '2026-12-24',
};
const ADMIN: KpiTaskStoreJob = {
    kind: 'full-reload',
    domain: DOMAIN,
    trigger: 'admin',
    slot: '1766470000000',
};

const passResult = (
    outcome: KpiTaskStorePassResult['outcome'],
    reason: string | null = null,
): KpiTaskStorePassResult => ({
    domain: DOMAIN,
    kind: 'delta',
    outcome,
    reason,
    deltaAt: null,
});

interface SetupOptions {
    mode?: 'off' | 'shadow' | 'on';
    laneBusy?: boolean;
    pass?: KpiTaskStorePassResult;
}

const setup = (options: SetupOptions = {}) => {
    const settings = {
        forDomain: jest.fn(() =>
            Promise.resolve({
                mode: options.mode ?? 'shadow',
                refreshIntervalMin: 15,
            }),
        ),
    };
    const seen: { callClass?: string; source?: string } = {};
    const lane = {
        tryRun: jest.fn(
            async (_domain: string, work: () => Promise<unknown>) =>
                options.laneBusy
                    ? { ran: false }
                    : { ran: true, value: await work() },
        ),
    };
    const passes = {
        run: jest.fn<
            Promise<KpiTaskStorePassResult>,
            [string, string, KpiTaskStorePassOptions]
        >(() => {
            const context = getCallContext();
            seen.callClass = context.callClass;
            seen.source = context.source;
            return Promise.resolve(options.pass ?? passResult('done'));
        }),
    };
    const jobs = { enqueue: jest.fn(() => Promise.resolve('retry-job')) };
    const warmUp = { warm: jest.fn(() => Promise.resolve(null)) };
    const marks = {
        markScheduledDelta: jest.fn<Promise<void>, [string, Date]>(() =>
            Promise.resolve(),
        ),
    };
    const runner = new KpiTaskStoreJobRunner(
        settings as never,
        lane as never,
        passes as never,
        jobs as never,
        warmUp as never,
        marks as never,
    );
    return { runner, settings, lane, passes, jobs, warmUp, seen, marks };
};

const optionsOf = (
    passes: ReturnType<typeof setup>['passes'],
): KpiTaskStorePassOptions => passes.run.mock.calls[0][2];

describe('KpiTaskStoreJobRunner (джоба очереди: режим, полоса, повторы)', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
        jest.spyOn(Logger.prototype, 'debug').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('режим «Выключено»: расписание и ночь — ничего (ни полосы, ни Битрикса)', async () => {
        const { runner, lane, passes } = setup({ mode: 'off' });
        expect(await runner.run(DELTA)).toEqual({ status: 'off' });
        expect(await runner.run(NIGHT)).toEqual({ status: 'off' });
        expect(lane.tryRun).not.toHaveBeenCalled();
        expect(passes.run).not.toHaveBeenCalled();
    });

    it('кнопка админки идёт и при «Выключено» (базу можно загрузить заранее)', async () => {
        const { runner, passes, settings } = setup({ mode: 'off' });
        const result = await runner.run(ADMIN);
        expect(result.status).toBe('ran');
        expect(settings.forDomain).not.toHaveBeenCalled();
        expect(passes.run).toHaveBeenCalledWith(
            DOMAIN,
            'full-reload',
            expect.anything(),
        );
    });

    it('проход — под фоновой полосой с меткой «жду» и фоновым классом вызовов', async () => {
        const { runner, lane, seen } = setup();
        await runner.run(DELTA);
        expect(lane.tryRun).toHaveBeenCalledWith(DOMAIN, expect.any(Function), {
            queueIfBusy: true,
        });
        expect(seen).toEqual({
            callClass: CALL_CLASS.background,
            source: 'queue:kpi-task-store',
        });
    });

    it('полоса занята: дочитка по расписанию — пропуск до следующего тика, без повтора', async () => {
        const { runner, jobs, passes } = setup({ laneBusy: true });
        expect(await runner.run(DELTA)).toEqual({
            status: 'busy',
            reason: 'фоновая полоса портала занята',
            retried: false,
        });
        expect(passes.run).not.toHaveBeenCalled();
        expect(jobs.enqueue).not.toHaveBeenCalled();
    });

    it.each([
        ['удачная', passResult('done')],
        ['упавшая', passResult('error', 'Битрикс: таймаут')],
        [
            'пропущенная (сменилась группа)',
            passResult('skipped', 'сменилась группа обзвона (41 → 89)'),
        ],
    ])(
        'дочитка по расписанию %s — метка расписания поставлена (интервал до следующей — от неё)',
        async (_name, pass) => {
            const { runner, marks } = setup({ pass });
            await runner.run(DELTA);
            expect(marks.markScheduledDelta).toHaveBeenCalledWith(
                DOMAIN,
                expect.any(Date),
            );
        },
    );

    it('метку расписания не ставят: полоса или замок заняты (следующий тик), ночь и кнопка', async () => {
        const busy = setup({ laneBusy: true });
        await busy.runner.run(DELTA);
        const locked = setup({ pass: passResult('locked', 'замок занят') });
        await locked.runner.run(DELTA);
        const night = setup();
        await night.runner.run(NIGHT);
        const admin = setup();
        await admin.runner.run(ADMIN);
        for (const { marks } of [busy, locked, night, admin]) {
            expect(marks.markScheduledDelta).not.toHaveBeenCalled();
        }
    });

    it('полоса занята ночью — повтор отложенной джобой через минуту (попытка 1)', async () => {
        const { runner, jobs } = setup({ laneBusy: true });
        const result = await runner.run(NIGHT);
        expect(result).toEqual(
            expect.objectContaining({ status: 'busy', retried: true }),
        );
        expect(jobs.enqueue).toHaveBeenCalledWith(
            { ...NIGHT, attempt: 1 },
            60_000,
        );
    });

    it('замок занят у кнопки — тоже повтор; после 30 повторов — сдаёмся с предупреждением', async () => {
        const locked = passResult(
            'locked',
            'замок хранилища задач занят: дочитка, идёт 3 с',
        );
        const first = setup({ pass: locked });
        await first.runner.run(ADMIN);
        expect(first.jobs.enqueue).toHaveBeenCalledWith(
            { ...ADMIN, attempt: 1 },
            60_000,
        );

        const last = setup({ pass: locked });
        const result = await last.runner.run({ ...ADMIN, attempt: 30 });
        expect(result).toEqual(
            expect.objectContaining({ status: 'busy', retried: false }),
        );
        expect(last.jobs.enqueue).not.toHaveBeenCalled();
    });

    it('дочитка по расписанию — с прогревом истории после удачи; ночь — без прогрева, с повышением до полной', async () => {
        const scheduled = setup();
        await scheduled.runner.run(DELTA);
        const deltaOptions = optionsOf(scheduled.passes);
        expect(deltaOptions.upgradeOpenToFull).toBe(false);
        expect(deltaOptions.afterDone).toBeDefined();
        const after = {
            domain: DOMAIN,
            portalId: 1n,
            groupId: 89,
            bitrix: {} as never,
            now: new Date(),
        };
        await deltaOptions.afterDone?.(after);
        expect(scheduled.warmUp.warm).toHaveBeenCalledWith(after);

        const night = setup();
        await night.runner.run(NIGHT);
        const nightOptions = optionsOf(night.passes);
        expect(nightOptions.upgradeOpenToFull).toBe(true);
        expect(nightOptions.afterDone).toBeUndefined();
        expect(nightOptions.waitForLimit).toBe(true);
    });
});
