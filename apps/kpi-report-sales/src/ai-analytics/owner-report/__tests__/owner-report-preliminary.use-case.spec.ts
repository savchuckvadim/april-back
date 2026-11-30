import { BadRequestException } from '@nestjs/common';
import { buildOwnerReportKey } from '../owner-report.cache-key.util';
import {
    CLOSED_KEY,
    DOMAIN,
    NOW,
    SUPER,
    PRELIMINARY_KEY,
    dto,
    makeUseCase,
    request,
} from './owner-report-preliminary.use-case.fixture';

/**
 * Предварительный отчёт (текущий месяц по вчера) в ручке отчёта: свой ключ
 * и jobId с датой «по», снапшот месяца не читается, отказ на первое число.
 */

describe('OwnerReportUseCase.lookup: предварительный отчёт', () => {
    it('текущий месяц — джоба с датой «по» вчера, своим ключом и jobId, признак preliminary', async () => {
        const { useCase, queue } = makeUseCase();
        const result = await useCase.lookup(
            request({ socketId: 's1' }),
            NOW,
            SUPER,
        );

        expect(PRELIMINARY_KEY).not.toBe(CLOSED_KEY);
        expect(PRELIMINARY_KEY).toContain('2026-11-05');
        expect(result).toEqual({
            status: 'queued',
            requestKey: PRELIMINARY_KEY,
            jobId: PRELIMINARY_KEY,
        });
        expect(queue.dispatch).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            expect.objectContaining({
                kind: 'month',
                periodKey: '2026-11',
                from: '2026-11-01',
                to: '2026-11-05',
                preliminary: true,
                requestKey: PRELIMINARY_KEY,
                socketId: 's1',
            }),
            PRELIMINARY_KEY,
            expect.objectContaining({ attempts: 1 }),
        );
    });

    it('снапшот месяца не читается, даже если он есть; кэш — по ключу с датой', async () => {
        const { useCase, reader, cache, queue } = makeUseCase({
            stored: dto(),
        });
        const result = await useCase.lookup(request(), NOW, SUPER);
        expect(reader.read).not.toHaveBeenCalled();
        expect(cache.getJson).toHaveBeenCalledWith(PRELIMINARY_KEY);
        expect(cache.getJson).not.toHaveBeenCalledWith(CLOSED_KEY);
        expect(result.status).toBe('queued');
        expect(queue.dispatch).toHaveBeenCalledTimes(1);
    });

    it('готовый предварительный из кэша отдаётся с актуальным предварительным периодом', async () => {
        const { useCase, queue } = makeUseCase({
            cached: { status: 'ready', data: { ...dto(), preliminary: true } },
        });
        expect(await useCase.lookup(request(), NOW, SUPER)).toMatchObject({
            status: 'ready',
            requestKey: PRELIMINARY_KEY,
            data: {
                preliminary: true,
                preliminaryPeriod: { periodKey: '2026-11', to: '2026-11-05' },
            },
        });
        expect(queue.dispatch).not.toHaveBeenCalled();
    });

    it('идущая сборка финального отчёта месяца не считается предварительной сборкой', async () => {
        const { useCase, queue } = makeUseCase({ runningKey: CLOSED_KEY });
        expect((await useCase.lookup(request(), NOW, SUPER)).status).toBe(
            'queued',
        );
        expect(queue.getJob).toHaveBeenCalledWith(
            expect.anything(),
            PRELIMINARY_KEY,
        );
        expect(queue.dispatch).toHaveBeenCalledTimes(1);
    });

    it('идущая предварительная сборка — processing под ключом с датой', async () => {
        const { useCase, queue } = makeUseCase({
            runningKey: PRELIMINARY_KEY,
        });
        expect(await useCase.lookup(request(), NOW, SUPER)).toEqual({
            status: 'processing',
            requestKey: PRELIMINARY_KEY,
            jobId: PRELIMINARY_KEY,
        });
        expect(queue.dispatch).not.toHaveBeenCalled();
    });

    it('forceRefresh не читает кэш и ставит предварительную джобу с флагом', async () => {
        const { useCase, cache, queue } = makeUseCase({
            cached: { status: 'ready', data: dto() },
        });
        await useCase.lookup(request({ forceRefresh: true }), NOW, SUPER);
        expect(cache.getJson).not.toHaveBeenCalled();
        expect(queue.dispatch).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            expect.objectContaining({
                preliminary: true,
                forceRefresh: true,
                requestKey: PRELIMINARY_KEY,
            }),
            PRELIMINARY_KEY,
            expect.anything(),
        );
    });

    it('последний день месяца — тоже предварительный: по 29-е включительно', async () => {
        const { useCase, queue } = makeUseCase();
        await useCase.lookup(
            request(),
            new Date('2026-11-30T09:00:00Z'),
            SUPER,
        );
        expect(queue.dispatch).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            expect.objectContaining({ to: '2026-11-29', preliminary: true }),
            buildOwnerReportKey(DOMAIN, 'month', '2026-11', '2026-11-29'),
            expect.anything(),
        );
    });

    it('первое число месяца — 400 с понятным текстом, джоба не ставится', async () => {
        const { useCase, queue } = makeUseCase();
        const first = new Date('2026-11-01T09:00:00Z');
        await expect(
            useCase.lookup(request(), first, SUPER),
        ).rejects.toBeInstanceOf(BadRequestException);
        await expect(useCase.lookup(request(), first, SUPER)).rejects.toThrow(
            'В этом месяце ещё нет завершённых дней: предварительный отчёт будет доступен завтра',
        );
        expect(queue.dispatch).not.toHaveBeenCalled();
    });

    it('пояс портала решает, какое сегодня число: по Москве уже декабрь, по Нью-Йорку ещё ноябрь', async () => {
        // 30.11 22:30 UTC: в Москве 01.12 01:30, в Нью-Йорке 30.11 17:30.
        const instant = new Date('2026-11-30T22:30:00Z');

        const moscow = makeUseCase({ timeZone: 'Europe/Moscow' });
        await moscow.useCase.lookup(request(), instant, SUPER);
        expect(moscow.queue.dispatch).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            expect.not.objectContaining({ preliminary: true }),
            CLOSED_KEY,
            expect.anything(),
        );
        expect(moscow.queue.dispatch).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            expect.objectContaining({ to: '2026-11-30' }),
            expect.anything(),
            expect.anything(),
        );

        const newYork = makeUseCase({ timeZone: 'America/New_York' });
        await newYork.useCase.lookup(request(), instant, SUPER);
        expect(newYork.queue.dispatch).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            expect.objectContaining({ to: '2026-11-29', preliminary: true }),
            buildOwnerReportKey(DOMAIN, 'month', '2026-11', '2026-11-29'),
            expect.anything(),
        );
    });
});
