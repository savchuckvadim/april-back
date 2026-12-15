import type { Job } from 'bull';
import { PLAN_INDICATOR_CODES } from '../../constants/plan-indicators.const';
import { PlanMirrorScheduler } from '../cron/plan-mirror.scheduler';
import {
    PlanMirrorProcessor,
    planMirrorMonthMarkKey,
} from '../queue/plan-mirror.processor';
import { PlanMirrorQueue } from '../services/plan-mirror.queue';
import type { PlanMirrorJob } from '../constants/plan-mirror.const';

const DOMAIN = 'alfacentr.bitrix24.ru';
const CALLS = PLAN_INDICATOR_CODES.calls_done;
const NOW = new Date('2026-12-15T06:00:00.000Z');

describe('PlanMirrorScheduler — зеркало на смене месяца', () => {
    function makeScheduler(marked: boolean) {
        const client = { exists: jest.fn().mockResolvedValue(marked ? 1 : 0) };
        const settings = {
            enabledDomains: jest.fn().mockResolvedValue([DOMAIN]),
        };
        const mirrors = {
            currentMonth: jest.fn().mockReturnValue({
                key: 'm:2026-12',
                from: '2026-12-01',
                to: '2026-12-31',
            }),
        };
        const queue = { enqueueMonth: jest.fn().mockResolvedValue(true) };
        const scheduler = new PlanMirrorScheduler(
            settings as never,
            mirrors as never,
            queue as never,
            { getClient: () => client } as never,
        );
        return { scheduler, client, queue };
    }

    it('месяц ещё не записан — тик только ставит задачу ростера по всем показателям', async () => {
        const mocks = makeScheduler(false);

        await expect(mocks.scheduler.dispatchAll(NOW)).resolves.toEqual([
            DOMAIN,
        ]);
        expect(mocks.client.exists).toHaveBeenCalledWith(
            planMirrorMonthMarkKey(DOMAIN, '2026-12'),
        );
        expect(mocks.queue.enqueueMonth).toHaveBeenCalledWith(
            DOMAIN,
            '2026-12',
            expect.arrayContaining([CALLS]),
        );
    });

    it('отметка месяца есть — задача не ставится', async () => {
        const mocks = makeScheduler(true);

        await expect(mocks.scheduler.dispatchAll(NOW)).resolves.toEqual([]);
        expect(mocks.queue.enqueueMonth).not.toHaveBeenCalled();
    });
});

describe('PlanMirrorQueue — постановка', () => {
    it('смена месяца — jobId по порталу и месяцу; правка — свой jobId; сбой постановки — false', async () => {
        const dispatcher = {
            dispatch: jest
                .fn<
                    Promise<unknown>,
                    [string, string, PlanMirrorJob, string, unknown]
                >()
                .mockResolvedValue({}),
        };
        const queue = new PlanMirrorQueue(dispatcher as never);

        await queue.enqueueMonth(DOMAIN, '2026-12', [CALLS]);
        expect(dispatcher.dispatch.mock.calls[0][3]).toBe(
            `kpi-plan-mirror:month:${DOMAIN}:2026-12`,
        );
        await queue.enqueue(DOMAIN, 'edit', [25], [CALLS]);
        expect(dispatcher.dispatch.mock.calls[1][2]).toEqual({
            domain: DOMAIN,
            kind: 'edit',
            userIds: [25],
            codes: [CALLS],
        });

        dispatcher.dispatch.mockRejectedValueOnce(new Error('redis down'));
        await expect(
            queue.enqueue(DOMAIN, 'edit', null, [CALLS]),
        ).resolves.toBe(false);
    });
});

describe('PlanMirrorProcessor — воркер зеркала', () => {
    function makeProcessor(
        options: { enabled?: boolean; fail?: boolean } = {},
    ) {
        const mirrors = {
            mirror: options.fail
                ? jest.fn().mockRejectedValue(new Error('Битрикс недоступен'))
                : jest.fn().mockResolvedValue({ month: '2026-12', updated: 3 }),
        };
        const settings = {
            enabled: jest.fn().mockResolvedValue(options.enabled ?? true),
        };
        const repository = { requirePortalId: jest.fn().mockResolvedValue(7n) };
        const states = { writeMirror: jest.fn().mockResolvedValue(undefined) };
        const client = { set: jest.fn().mockResolvedValue('OK') };
        const processor = new PlanMirrorProcessor(
            mirrors as never,
            settings as never,
            repository as never,
            states as never,
            { getClient: () => client } as never,
        );
        return { processor, mirrors, states, client };
    }

    const job = (
        data: Partial<PlanMirrorJob>,
        attemptsMade = 0,
    ): Job<PlanMirrorJob> =>
        ({
            data: {
                domain: DOMAIN,
                kind: 'month',
                userIds: null,
                codes: [CALLS],
                month: '2026-12',
                ...data,
            },
            opts: { attempts: 5 },
            attemptsMade,
        }) as unknown as Job<PlanMirrorJob>;

    it('настройку выключили, пока задача ждала, — ничего не пишет', async () => {
        const mocks = makeProcessor({ enabled: false });

        await mocks.processor.handle(job({}));

        expect(mocks.mirrors.mirror).not.toHaveBeenCalled();
    });

    it('смена месяца: после подтверждённой записи — месяц зеркала в состоянии и отметка месяца', async () => {
        const mocks = makeProcessor();

        await mocks.processor.handle(job({}));

        expect(mocks.states.writeMirror).toHaveBeenCalledWith(7n, DOMAIN, {
            lastMirrorMonth: '2026-12',
            mirrorFailedAt: null,
        });
        expect(mocks.client.set).toHaveBeenCalledWith(
            planMirrorMonthMarkKey(DOMAIN, '2026-12'),
            '1',
            'EX',
            expect.any(Number),
        );
    });

    it('правка: запись без отметки месяца', async () => {
        const mocks = makeProcessor();

        await mocks.processor.handle(job({ kind: 'edit', userIds: [25] }));

        expect(mocks.mirrors.mirror).toHaveBeenCalledWith(
            DOMAIN,
            [25],
            [CALLS],
        );
        expect(mocks.client.set).not.toHaveBeenCalled();
    });

    it('сбой: не последняя попытка — только повтор; последняя — момент сбоя в состояние, отметки месяца нет', async () => {
        const early = makeProcessor({ fail: true });
        await expect(early.processor.handle(job({}, 0))).rejects.toThrow();
        expect(early.states.writeMirror).not.toHaveBeenCalled();

        const last = makeProcessor({ fail: true });
        await expect(last.processor.handle(job({}, 4))).rejects.toThrow();
        expect(last.states.writeMirror).toHaveBeenCalledWith(
            7n,
            DOMAIN,
            expect.objectContaining({
                mirrorFailedAt: expect.any(String) as unknown,
            }),
        );
        expect(last.client.set).not.toHaveBeenCalled();
    });
});
