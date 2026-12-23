import { Logger } from '@nestjs/common';
import { Prisma } from 'generated/prisma';
import type { KpiTaskSyncState } from '@lib/kpi-task-store';
import { CALL_CLASS, getCallContext } from '@lib/core/call-context';
import { KpiTaskStoreScheduleService } from '../services/task-store-schedule.service';
import { DOMAIN, syncState } from './task-store.fixture';

/** Москва (UTC+3): 07:00 UTC = 10:00 местного, четверг 24.12.2026. */
const DAY = new Date('2026-12-24T07:00:00Z');

interface SetupOptions {
    portals?: { domain: string; refreshIntervalMin: number }[];
    sync?: KpiTaskSyncState | null;
    /** Рабочее ли время в момент; по умолчанию — да. */
    working?: (at: Date) => boolean;
    pending?: boolean;
    findError?: Error;
    /** Прошлая дочитка по расписанию (метка в Redis); по умолчанию — 16 мин назад. */
    lastScheduled?: Date | null;
}

const setup = (options: SetupOptions = {}) => {
    const settings = {
        enabledPortals: jest.fn(() =>
            Promise.resolve(
                (
                    options.portals ?? [
                        { domain: DOMAIN, refreshIntervalMin: 15 },
                    ]
                ).map(portal => ({ ...portal, mode: 'shadow' })),
            ),
        ),
    };
    const portals = { requirePortalId: jest.fn(() => Promise.resolve(1n)) };
    const sync =
        'sync' in options
            ? options.sync
            : syncState({
                  deltaAt: new Date(DAY.getTime() - 16 * 60_000),
                  updatedAt: new Date(DAY.getTime() - 16 * 60_000),
              });
    const syncs = {
        find: jest.fn(() =>
            options.findError
                ? Promise.reject(options.findError)
                : Promise.resolve(sync ?? null),
        ),
    };
    const calendarClasses: string[] = [];
    const workingHours = {
        isWorkingTime: jest.fn((_domain: string, at: Date) => {
            calendarClasses.push(getCallContext().callClass);
            return Promise.resolve(
                options.working ? options.working(at) : true,
            );
        }),
    };
    const jobs = {
        enqueue: jest.fn((job: { slot: string; kind: string }) =>
            Promise.resolve(`job:${job.kind}:${job.slot}`),
        ),
        enqueueOnce: jest.fn((job: { slot: string; kind: string }) =>
            Promise.resolve(`night:${job.kind}:${job.slot}`),
        ),
        hasPendingJob: jest.fn(() => Promise.resolve(options.pending === true)),
    };
    const marks = {
        lastScheduledDelta: jest.fn(() =>
            Promise.resolve(
                'lastScheduled' in options
                    ? (options.lastScheduled ?? null)
                    : new Date(DAY.getTime() - 16 * 60_000),
            ),
        ),
    };
    const service = new KpiTaskStoreScheduleService(
        settings as never,
        portals as never,
        syncs as never,
        workingHours as never,
        jobs as never,
        marks as never,
    );
    return { service, jobs, workingHours, syncs, calendarClasses, marks };
};

const at = (iso: string) => () => new Date(iso);

/** Последняя попытка — вчера вечером (интервал точно прошёл). */
const YESTERDAY_AT = new Date('2026-12-23T16:00:00Z');
const YESTERDAY = syncState({
    deltaAt: YESTERDAY_AT,
    updatedAt: YESTERDAY_AT,
});

describe('KpiTaskStoreScheduleService (тик раз в минуту)', () => {
    let warn: jest.SpyInstance;
    beforeEach(() => {
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('рабочее время, интервал прошёл — дочитка, слот — минута тика; календарь — фоновым классом', async () => {
        const { service, jobs, calendarClasses } = setup();
        expect(await service.runDue(() => DAY)).toEqual([
            'job:delta:2026-12-24T07:00',
        ]);
        expect(jobs.enqueue).toHaveBeenCalledWith({
            kind: 'delta',
            domain: DOMAIN,
            trigger: 'schedule',
            slot: '2026-12-24T07:00',
        });
        expect(calendarClasses).toEqual([CALL_CLASS.background]);
    });

    it('дочитки на входе (свежие delta_at и updated_at) дочитку по расписанию не отодвигают: интервал — от метки расписания', async () => {
        const { service, jobs, marks } = setup({
            sync: syncState({
                deltaAt: new Date(DAY.getTime() - 60_000),
                updatedAt: new Date(DAY.getTime() - 60_000),
            }),
        });
        expect(await service.runDue(() => DAY)).toHaveLength(1);
        expect(marks.lastScheduledDelta).toHaveBeenCalledWith(DOMAIN);
        expect(jobs.enqueue).toHaveBeenCalledTimes(1);
    });

    it('с прошлой дочитки по расписанию 5 мин (пропуск при смене группы тоже попытка) — ничего', async () => {
        const { service, jobs } = setup({
            lastScheduled: new Date(DAY.getTime() - 5 * 60_000),
        });
        expect(await service.runDue(() => DAY)).toEqual([]);
        expect(jobs.enqueue).not.toHaveBeenCalled();
    });

    it('курсор дочитки отстал (упёрлась в предохранитель) — днём дочитку не ставим до полной перечитки', async () => {
        const { service, jobs } = setup({
            sync: syncState({ cursorChangedAt: null, status: 'error' }),
            lastScheduled: null,
        });
        expect(await service.runDue(() => DAY)).toEqual([]);
        expect(jobs.enqueue).not.toHaveBeenCalled();
    });

    it('курсор отстал — ночью полная, а не перечитка открытых', async () => {
        const { service, jobs } = setup({
            sync: syncState({ cursorChangedAt: null }),
        });
        await service.runDue(at('2026-12-24T00:30:00Z'));
        expect(jobs.enqueueOnce).toHaveBeenCalledWith(
            expect.objectContaining({ kind: 'full-reload' }),
        );
    });

    it('интервал портала не прошёл — ничего, календарь не спрашиваем', async () => {
        const { service, jobs, workingHours } = setup({
            portals: [{ domain: DOMAIN, refreshIntervalMin: 30 }],
        });
        expect(await service.runDue(() => DAY)).toEqual([]);
        expect(jobs.enqueue).not.toHaveBeenCalled();
        expect(workingHours.isWorkingTime).not.toHaveBeenCalled();
    });

    it('за 60 минут до начала рабочего дня — уже дочитываем; раньше — нет', async () => {
        const startsAt = new Date('2026-12-24T06:00:00Z'); // 09:00 МСК
        const working = (moment: Date) =>
            moment.getTime() >= startsAt.getTime();
        const early = setup({
            working,
            sync: YESTERDAY,
            lastScheduled: YESTERDAY_AT,
        });
        expect(
            await early.service.runDue(at('2026-12-24T05:10:00Z')),
        ).toHaveLength(1);
        const tooEarly = setup({
            working,
            sync: YESTERDAY,
            lastScheduled: YESTERDAY_AT,
        });
        expect(
            await tooEarly.service.runDue(at('2026-12-24T04:50:00Z')),
        ).toEqual([]);
        expect(tooEarly.jobs.enqueue).not.toHaveBeenCalled();
    });

    it('вне рабочего времени (вечер) — ничего', async () => {
        const { service, jobs } = setup({ working: () => false });
        expect(await service.runDue(at('2026-12-24T17:00:00Z'))).toEqual([]);
        expect(jobs.enqueue).not.toHaveBeenCalled();
    });

    it('у портала уже ждёт проход — дочитку поверх не ставим', async () => {
        const { service, jobs } = setup({ pending: true });
        expect(await service.runDue(() => DAY)).toEqual([]);
        expect(jobs.enqueue).not.toHaveBeenCalled();
    });

    it('полной загрузки нет — днём ничего (первая загрузка — только ночью)', async () => {
        const { service, jobs } = setup({ sync: null });
        expect(await service.runDue(() => DAY)).toEqual([]);
        expect(jobs.enqueue).not.toHaveBeenCalled();
        expect(jobs.enqueueOnce).not.toHaveBeenCalled();
    });

    it('ночь 03:30 по поясу портала, будний день — перечитка открытых, jobId по местной дате', async () => {
        const { service, jobs, workingHours } = setup();
        expect(await service.runDue(at('2026-12-24T00:30:00Z'))).toEqual([
            'night:open-reload:2026-12-24',
        ]);
        expect(jobs.enqueueOnce).toHaveBeenCalledWith({
            kind: 'open-reload',
            domain: DOMAIN,
            trigger: 'nightly',
            slot: '2026-12-24',
        });
        expect(workingHours.isWorkingTime).not.toHaveBeenCalled();
    });

    it('ночь на воскресенье — полная; нет полной загрузки — полная в первую же ночь', async () => {
        const sunday = setup();
        await sunday.service.runDue(at('2026-12-27T00:30:00Z'));
        expect(sunday.jobs.enqueueOnce).toHaveBeenCalledWith(
            expect.objectContaining({
                kind: 'full-reload',
                slot: '2026-12-27',
            }),
        );
        const first = setup({ sync: null });
        await first.service.runDue(at('2026-12-24T00:30:00Z'));
        expect(first.jobs.enqueueOnce).toHaveBeenCalledWith(
            expect.objectContaining({ kind: 'full-reload' }),
        );
    });

    it('ночь — по местному поясу: Новосибирск (+7) в 03:30 = 20:30 UTC прошлых суток', async () => {
        const novosibirsk = 'alfacentr.bitrix24.ru';
        const { service, jobs } = setup({
            portals: [{ domain: novosibirsk, refreshIntervalMin: 15 }],
        });
        await service.runDue(at('2026-12-23T20:30:00Z'));
        expect(jobs.enqueueOnce).toHaveBeenCalledWith(
            expect.objectContaining({
                domain: novosibirsk,
                slot: '2026-12-24',
            }),
        );
    });

    it('до 03:30 ночи — ничего; глубокой ночью календарь не спрашиваем', async () => {
        const { service, jobs, workingHours } = setup({
            sync: YESTERDAY,
            lastScheduled: YESTERDAY_AT,
        });
        expect(await service.runDue(at('2026-12-24T00:29:00Z'))).toEqual([]);
        expect(jobs.enqueueOnce).not.toHaveBeenCalled();
        expect(workingHours.isWorkingTime).not.toHaveBeenCalled();
    });

    it('нет порталов с режимом не «Выключено» — к таблицам задач не обращаемся', async () => {
        const { service, syncs } = setup({ portals: [] });
        expect(await service.runDue(() => DAY)).toEqual([]);
        expect(syncs.find).not.toHaveBeenCalled();
    });

    it('таблиц нет — предупреждение, остальные порталы идут дальше', async () => {
        const missing = new Prisma.PrismaClientKnownRequestError(
            'нет таблицы',
            {
                code: 'P2021',
                clientVersion: 'test',
            },
        );
        const { service } = setup({
            findError: missing,
            portals: [
                { domain: DOMAIN, refreshIntervalMin: 15 },
                { domain: 'gsirk.bitrix24.ru', refreshIntervalMin: 15 },
            ],
        });
        expect(await service.runDue(() => DAY)).toEqual([]);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('таблиц хранилища задач в базе нет'),
        );
        expect(warn).toHaveBeenCalledTimes(2);
    });
});
