import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
    ReportResultCacheService,
    type ReportResultEnvelope,
} from '../../report';
import { buildDigestPresentationsKey } from '../cache/digest-cache-key.util';
import { DigestPartitionCacheService } from '../cache/digest-partition-cache.service';
import { KpiDigestController } from '../controllers/digest.controller';
import { KpiDigestRequestDto } from '../dto/digest-request.dto';
import type { KpiDigestReportDto } from '../dto/digest-response.dto';
import type { KpiDigestJob } from '../dto/digest.job.dto';
import {
    digestDeferredAsPending,
    digestPresentationsModeOf,
    isDigestPresentationsBuiltSince,
    servesDigestPresentationsMode,
} from '../lib/digest-presentations-mode.util';
import { KpiDigestQueueProcessor } from '../queue/digest.processor';
import { DigestUseCase } from '../use-cases/digest.use-case';
import { DIGEST_DAY, digestFilters } from './digest-use-case.fixture';
import { notifierFor } from '../../report/__tests__/fixtures/report-waiters.fixture';

/**
 * Презентации по требованию на входе: флаг запроса (по умолчанию now),
 * режим части C (у «Пересчитать» — всегда now), итог без презентаций
 * (deferred) запросу now не отдаётся как полный — ставится расчёт, с
 * progressive — промежуточный ответ; запросу onDemand — тоже, если часть C
 * дня собрана позже него; без флага — как раньше; воркер передаёт флаг
 * генерации.
 */

const DOMAIN = 'example.bitrix24.ru';
const RESULT_KEY = `v1:result:${DIGEST_DAY}:42`;
const REQUEST_KEY = `day|${DIGEST_DAY}|${DIGEST_DAY}|42`;

const reportOf = (presentations: 'ready' | 'deferred') =>
    ({
        generatedAt: '2026-12-23T09:19:02.000Z',
        employees: [],
        presentations: presentations === 'ready' ? { items: [] } : null,
        sections: { tasks: 'ready', presentations },
    }) as unknown as KpiDigestReportDto;

const ready = (
    data: KpiDigestReportDto,
): ReportResultEnvelope<KpiDigestReportDto> => ({
    status: 'ready',
    data,
    generatedAt: data.generatedAt,
});

/** Партиция презентаций дня в кэше: момент сборки, нет или сбой чтения. */
type PartitionRead = { builtAt: string } | null | Error;

function controllerOf(
    envelope: ReportResultEnvelope<KpiDigestReportDto>,
    partition: PartitionRead = null,
) {
    const jobs = {
        schedule: jest.fn<Promise<void>, [{ data: KpiDigestJob }]>(() =>
            Promise.resolve(),
        ),
    };
    const resultCache = {
        getEnvelope: jest.fn(() => Promise.resolve(envelope)),
        drop: jest.fn(() => Promise.resolve()),
    };
    const partitionCache = {
        get: jest.fn(() =>
            partition instanceof Error
                ? Promise.reject(partition)
                : Promise.resolve(partition),
        ),
    };
    const controller = new KpiDigestController(
        jobs as never,
        resultCache as never,
        partitionCache as never,
        notifierFor({ sendToClient: jest.fn() }),
    );
    const request = (extra: Partial<KpiDigestRequestDto> = {}) =>
        controller.getDigest({
            domain: DOMAIN,
            filters: digestFilters(['42']),
            socketId: 'socket-1',
            ...extra,
        });
    return { jobs, request, partitionCache };
}

describe('KpiDigestRequestDto.presentations', () => {
    const base = {
        domain: DOMAIN,
        filters: { kind: 'day', date: DIGEST_DAY, departament: [] },
    };

    it.each([
        ['без флага', {}, []],
        ['now', { presentations: 'now' }, []],
        ['onDemand', { presentations: 'onDemand' }, []],
        ['чужое значение', { presentations: 'later' }, ['presentations']],
        ['не строка', { presentations: true }, ['presentations']],
    ])('%s', async (_title, extra, invalid) => {
        const dto = plainToInstance(KpiDigestRequestDto, {
            ...base,
            ...extra,
        });

        const errors = await validate(dto);

        expect(errors.map(error => error.property)).toEqual(invalid);
    });
});

describe('digestPresentationsModeOf', () => {
    it('без флага — now (как раньше); onDemand — onDemand; «Пересчитать» — всегда now', () => {
        expect(digestPresentationsModeOf({})).toBe('now');
        expect(digestPresentationsModeOf({ presentations: 'onDemand' })).toBe(
            'onDemand',
        );
        expect(
            digestPresentationsModeOf({
                presentations: 'onDemand',
                forceRefresh: true,
            }),
        ).toBe('now');
    });

    it('итог без презентаций полон только для onDemand; конверт без sections (до частей) — полон для всех', () => {
        const deferred = reportOf('deferred');
        const old = { generatedAt: 'x' } as KpiDigestReportDto;

        expect(servesDigestPresentationsMode(deferred, 'onDemand')).toBe(true);
        expect(servesDigestPresentationsMode(deferred, 'now')).toBe(false);
        expect(servesDigestPresentationsMode(reportOf('ready'), 'now')).toBe(
            true,
        );
        expect(servesDigestPresentationsMode(old, 'now')).toBe(true);
        expect(digestDeferredAsPending(deferred)).toEqual({
            ...deferred,
            sections: { tasks: 'ready', presentations: 'pending' },
        });
    });

    it.each([
        ['собрана после итога', '2026-12-23T09:19:30.000Z', true],
        [
            'начата до итога в пределах запаса на сборку (записана после)',
            '2026-12-23T09:17:30.000Z',
            true,
        ],
        [
            'старше запаса — для того расчёта уже несвежая',
            '2026-12-23T09:15:00.000Z',
            false,
        ],
        ['дата не читается', 'вчера', false],
    ])(
        'часть C дня собрана позже итога без неё: %s — %s',
        (_title, builtAt, expected) => {
            expect(
                isDigestPresentationsBuiltSince(reportOf('deferred'), {
                    builtAt,
                }),
            ).toBe(expected);
        },
    );

    it('партиции нет — итог без презентаций не устарел', () => {
        expect(
            isDigestPresentationsBuiltSince(reportOf('deferred'), null),
        ).toBe(false);
    });
});

describe('KpiDigestController: презентации по требованию', () => {
    it('итог без презентаций, запрос onDemand — ready как есть, без постановки', async () => {
        const data = reportOf('deferred');
        const { jobs, request, partitionCache } = controllerOf(ready(data));

        await expect(
            request({ presentations: 'onDemand', progressive: true }),
        ).resolves.toEqual({ status: 'ready', data, requestKey: REQUEST_KEY });
        expect(jobs.schedule).not.toHaveBeenCalled();
        expect(partitionCache.get).toHaveBeenCalledWith(
            DOMAIN,
            buildDigestPresentationsKey(DIGEST_DAY),
        );
    });

    it('итог без презентаций, запрос onDemand, а часть C дня собрана позже (фон) — расчёт: partial, презентации pending, C — из кэша', async () => {
        const data = reportOf('deferred');
        const { jobs, request } = controllerOf(ready(data), {
            builtAt: '2026-12-23T09:19:30.000Z',
        });

        await expect(
            request({ presentations: 'onDemand', progressive: true }),
        ).resolves.toEqual({
            status: 'partial',
            data: {
                ...data,
                sections: { tasks: 'ready', presentations: 'pending' },
            },
            requestKey: REQUEST_KEY,
        });
        expect(jobs.schedule).toHaveBeenCalledTimes(1);
        expect(jobs.schedule.mock.calls[0][0].data.presentations).toBe(
            'onDemand',
        );
    });

    it.each([
        [
            'часть C старше итога (для него уже несвежая)',
            { builtAt: '2026-12-23T09:10:00.000Z' },
        ],
        ['сбой чтения кэша', new Error('redis down')],
    ])(
        'итог без презентаций, запрос onDemand: %s — ready как есть',
        async (_title, partition: PartitionRead) => {
            const data = reportOf('deferred');
            const { jobs, request } = controllerOf(ready(data), partition);

            await expect(
                request({ presentations: 'onDemand', progressive: true }),
            ).resolves.toEqual({
                status: 'ready',
                data,
                requestKey: REQUEST_KEY,
            });
            expect(jobs.schedule).not.toHaveBeenCalled();
        },
    );

    it('полный итог, запрос onDemand — кэш презентаций не читается', async () => {
        const { request, partitionCache } = controllerOf(
            ready(reportOf('ready')),
        );

        await request({ presentations: 'onDemand' });

        expect(partitionCache.get).not.toHaveBeenCalled();
    });

    it('итог без презентаций, запрос без флага (старый фронт) — не полный: queued и расчёт с now', async () => {
        const { jobs, request } = controllerOf(ready(reportOf('deferred')));

        await expect(request()).resolves.toEqual({
            status: 'queued',
            requestKey: REQUEST_KEY,
        });
        expect(jobs.schedule).toHaveBeenCalledTimes(1);
        expect(jobs.schedule.mock.calls[0][0].data).toMatchObject({
            resultKey: RESULT_KEY,
            presentations: 'now',
        });
    });

    it('итог без презентаций, запрос now с progressive — partial (основа и задачи сразу, презентации pending), расчёт ставится', async () => {
        const data = reportOf('deferred');
        const { jobs, request } = controllerOf(ready(data));

        const response = await request({
            presentations: 'now',
            progressive: true,
        });

        expect(response).toEqual({
            status: 'partial',
            data: {
                ...data,
                sections: { tasks: 'ready', presentations: 'pending' },
            },
            requestKey: REQUEST_KEY,
        });
        expect(jobs.schedule).toHaveBeenCalledTimes(1);
        expect(jobs.schedule.mock.calls[0][0].data.presentations).toBe('now');
    });

    it('полный итог — ready при любом флаге', async () => {
        for (const presentations of ['now', 'onDemand'] as const) {
            const data = reportOf('ready');
            const { jobs, request } = controllerOf(ready(data));

            await expect(request({ presentations })).resolves.toEqual({
                status: 'ready',
                data,
                requestKey: REQUEST_KEY,
            });
            expect(jobs.schedule).not.toHaveBeenCalled();
        }
    });

    it('флаг onDemand уходит в задачу', async () => {
        const { jobs, request } = controllerOf({
            status: 'partial',
            data: reportOf('ready'),
            generatedAt: 'x',
        });

        await request({ presentations: 'onDemand' });

        expect(jobs.schedule.mock.calls[0][0].data.presentations).toBe(
            'onDemand',
        );
    });
});

describe('KpiDigestQueueProcessor: флаг презентаций — в генерацию', () => {
    afterEach(() => jest.restoreAllMocks());

    it.each([['onDemand' as const], [undefined]])(
        'presentations: %s',
        async presentations => {
            jest.spyOn(DigestUseCase.prototype, 'init').mockResolvedValue();
            const generate = jest
                .spyOn(DigestUseCase.prototype, 'generate')
                .mockResolvedValue(reportOf('ready'));
            const appCache = {
                get: jest.fn(() => Promise.resolve(null)),
                set: jest.fn(() => Promise.resolve()),
            };
            const recounts = {
                renew: jest.fn(() => Promise.resolve()),
                release: jest.fn(() => Promise.resolve()),
                supersedes: jest.fn(() => Promise.resolve(false)),
            };
            const processor = new KpiDigestQueueProcessor(
                notifierFor({ sendToClient: jest.fn() }),
                {} as never,
                new ReportResultCacheService(appCache as never),
                new DigestPartitionCacheService(appCache as never),
                undefined as never,
                undefined as never,
                undefined as never,
                recounts as never,
                {
                    intervalOfDomain: jest.fn(() => Promise.resolve(0)),
                } as never,
                // Хранилище задач (задача 5) нет — задачи только из Битрикса.
                undefined as never,
            );

            await processor.handleDigest({
                id: 'digest:job',
                data: {
                    domain: DOMAIN,
                    filters: digestFilters(['42']),
                    socketId: 'socket-1',
                    requestKey: REQUEST_KEY,
                    resultKey: RESULT_KEY,
                    forceRefresh: false,
                    presentations,
                },
                attemptsMade: 0,
                opts: { attempts: 2 },
                processedOn: Date.now(),
            } as never);

            expect(generate).toHaveBeenCalledTimes(1);
            expect(generate.mock.calls[0][1]?.presentations).toBe(
                presentations,
            );
        },
    );
});
