import { Logger } from '@nestjs/common';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { PBXService } from '@lib/pbx';
import { QueueDispatcherService } from '@lib/queue/dispatch/queue-dispatcher.service';
import { InitDealRescueService } from '../rescue/init-deal-rescue.service';
import { InitDealProgressStore } from '../services/init-deal-progress.store';
import {
    emptyInitDealProgress,
    InitDealProgress,
} from '../lib/init-deal-progress';
import { InitDealRescueMarker } from '../lib/init-deal-rescue.decision';

dayjs.extend(utc);
dayjs.extend(timezone);

const TYPE = 9;
const DOMAIN = 'test.bitrix24.ru';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const F = (code: string): string => `UF_RPA_${TYPE}_${code.toUpperCase()}`;
const QUEUED = F('rpa_init_deal_queued_at');
const DONE = F('rpa_init_deal_done_at');
const SERVICE_DEAL = F('rpa_service_deal_id');

/** Отметка «N минут назад» по времени портала (Москва). */
const stampAgo = (minutes: number): string =>
    dayjs(NOW.getTime() - minutes * 60_000)
        .tz('Europe/Moscow')
        .format('DD.MM.YYYY HH:mm:ss');

const OPTIONS = {
    dryRun: false,
    graceMinutes: 15,
    lookbackHours: 72,
    maxPerRun: 10,
};

interface Setup {
    items: Record<string, unknown>[];
    progress?: Record<number, InitDealProgress>;
    marker?: Record<number, InitDealRescueMarker>;
    /** Состояние джобы заявки в очереди; нет — джобы нет. */
    jobState?: Record<string, string>;
    /** Поля подстраховки на RPA не установлены. */
    noFields?: boolean;
}

function setup(s: Setup) {
    const portal = {
        getRpaByCode: () => ({ bitrixId: TYPE }),
        getRpaFieldBitrixIdByCode: (_rpa: string, code: string) =>
            s.noFields ? undefined : F(code),
        getTimezone: () => 'Europe/Moscow',
    };
    const bitrix = {
        rpaItem: {
            list: jest.fn(async () => {
                await Promise.resolve();
                return { result: { items: s.items } };
            }),
        },
    };
    const pbx = {
        init: jest.fn(async () => {
            await Promise.resolve();
            return { bitrix, PortalModel: portal };
        }),
    };
    const queue = {
        getJob: jest.fn(async (jobId: string) => {
            await Promise.resolve();
            const state = s.jobState?.[jobId];
            return state
                ? {
                      getState: async () => Promise.resolve(state),
                      remove: async () => Promise.resolve(),
                  }
                : null;
        }),
    };
    const dispatcher = {
        getQueue: jest.fn(() => queue),
        dispatch: jest.fn(async () => Promise.resolve({})),
    };
    const savedMarkers: InitDealRescueMarker[] = [];
    const store = {
        loadProgress: jest.fn(
            async (_d: string, ref: { itemId: number }) =>
                await Promise.resolve(s.progress?.[ref.itemId] ?? null),
        ),
        loadRescueMarker: jest.fn(
            async (_d: string, ref: { itemId: number }) =>
                await Promise.resolve(s.marker?.[ref.itemId] ?? null),
        ),
        saveRescueMarker: jest.fn(
            async (_d: string, _r: unknown, marker: InitDealRescueMarker) => {
                await Promise.resolve();
                savedMarkers.push(marker);
            },
        ),
    };
    const service = new InitDealRescueService(
        pbx as unknown as PBXService,
        dispatcher as unknown as QueueDispatcherService,
        store as unknown as InitDealProgressStore,
    );
    return { service, dispatcher, savedMarkers, bitrix };
}

describe('InitDealRescueService', () => {
    let warn: jest.SpyInstance;

    beforeEach(() => {
        warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
    });

    afterEach(() => jest.restoreAllMocks());

    it('зависшую заявку перезапускает той же джобой и сообщает в Telegram', async () => {
        const { service, dispatcher, savedMarkers } = setup({
            items: [{ id: 42, [QUEUED]: stampAgo(30) }],
            progress: {
                42: {
                    ...emptyInitDealProgress(),
                    dealId: 501,
                    flow: 'renewal',
                },
            },
        });

        const run = await service.runForDomain(DOMAIN, OPTIONS, NOW);

        expect(run.dispatched).toBe(1);
        expect(dispatcher.dispatch).toHaveBeenCalledWith(
            'service-deals',
            'service-deal-init',
            expect.objectContaining({
                auth: { domain: DOMAIN },
                document_id: expect.arrayContaining(['9:42']) as string[],
                flow: 'renewal',
            }),
            'service-deal-init_test.bitrix24.ru_9_42',
            expect.objectContaining({ attempts: 3 }),
        );
        expect(savedMarkers[0]?.attempts).toBe(1);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('/rpa/item/9/42/'),
            expect.objectContaining({ telegram: true, domain: DOMAIN }),
        );
    });

    it('пропускает заведённые, свежие, без отметки, отданные людям и стоящие в очереди', async () => {
        const { service, dispatcher } = setup({
            items: [
                { id: 1, [QUEUED]: stampAgo(30), [DONE]: stampAgo(20) },
                { id: 2, [QUEUED]: stampAgo(5) },
                { id: 3 },
                { id: 4, [QUEUED]: stampAgo(30), [SERVICE_DEAL]: 501 },
                { id: 5, [QUEUED]: stampAgo(30) },
            ],
            progress: {
                4: {
                    ...emptyInitDealProgress(),
                    dealId: 501,
                    manual: { at: 'x', steps: ['ork-tasks'], reason: 'y' },
                },
            },
            jobState: { 'service-deal-init_test.bitrix24.ru_9_5': 'active' },
        });

        const run = await service.runForDomain(DOMAIN, OPTIONS, NOW);

        expect(run.dispatched).toBe(0);
        expect(run.skipped).toEqual({
            done: 1,
            'too-fresh': 1,
            'no-marker': 1,
            'manual-check': 1,
            'awaiting-queue': 1,
        });
        expect(dispatcher.dispatch).not.toHaveBeenCalled();
    });

    it('холостой ход сообщает о заявке один раз и ничего не ставит', async () => {
        const first = setup({
            items: [{ id: 42, [QUEUED]: stampAgo(30) }],
        });

        const run = await first.service.runForDomain(
            DOMAIN,
            { ...OPTIONS, dryRun: true },
            NOW,
        );

        expect(run.dryRun).toBe(1);
        expect(first.dispatcher.dispatch).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledTimes(1);
        const marker = first.savedMarkers[0];
        expect(marker?.dryRunNotified).toBe(true);

        // следующий тик: отметка в заявке та же — второго сообщения нет
        warn.mockClear();
        const second = setup({
            items: [{ id: 42, [QUEUED]: stampAgo(30) }],
            marker: marker ? { 42: marker } : {},
        });
        await second.service.runForDomain(
            DOMAIN,
            { ...OPTIONS, dryRun: true },
            NOW,
        );
        expect(warn).not.toHaveBeenCalled();
        expect(second.dispatcher.dispatch).not.toHaveBeenCalled();
    });

    it('без полей подстраховки на портале — предупреждение и пропуск', async () => {
        const { service, bitrix } = setup({ items: [], noFields: true });

        const run = await service.runForDomain(DOMAIN, OPTIONS, NOW);

        expect(run.warnings[0]).toContain('rpa_init_deal_queued_at');
        expect(bitrix.rpaItem.list).not.toHaveBeenCalled();
    });
});
