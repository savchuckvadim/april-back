import { Logger } from '@nestjs/common';
import {
    DOMAIN,
    NOW,
    PRELIMINARY_KEY,
    closedData,
    makeJob,
    preliminaryData,
    prepareJobSpec,
} from './owner-report-preliminary.job.fixture';

/**
 * Предварительный отчёт в джобе: снапшот месяца не пишется, кэш на два
 * часа под ключом с датой «по», данные с первого числа по вчера; закрытый
 * период — как раньше.
 */

const NOTE_START = 'Месяц не закончен: в отчёте данные по 05.11 включительно.';

describe('OwnerReportJobUseCase: предварительный отчёт', () => {
    prepareJobSpec();

    it('снапшот не пишется; кэш — на два часа под ключом с датой «по»; WS done', async () => {
        const { job, store, cache, ws, loader } = makeJob();
        const dto = await job.execute(preliminaryData(), NOW);

        expect(store.upsert).not.toHaveBeenCalled();
        expect(store.records).toHaveLength(0);
        expect(cache.setJson).toHaveBeenCalledTimes(1);
        expect(cache.setJson).toHaveBeenCalledWith(
            PRELIMINARY_KEY,
            { status: 'ready', data: dto },
            2 * 60 * 60,
        );
        expect(ws.sendToClient).toHaveBeenCalledWith('s1', {
            event: 'ai-analytics:owner-report:done',
            data: {
                requestKey: PRELIMINARY_KEY,
                generatedAt: NOW.toISOString(),
            },
        });
        // Данные — с первого числа по вчера; сравнение — с прошлым месяцем целиком.
        expect(loader.load).toHaveBeenCalledWith(
            DOMAIN,
            expect.objectContaining({ from: '2026-11-01', to: '2026-11-05' }),
            expect.objectContaining({ from: '2026-10-01', to: '2026-10-31' }),
            NOW,
        );
    });

    it('в ответе признак, дата «по», заголовок, подпись и примечание', async () => {
        const { job } = makeJob();
        const dto = await job.execute(preliminaryData(), NOW);
        expect(dto).toMatchObject({
            kind: 'month',
            periodKey: '2026-11',
            from: '2026-11-01',
            to: '2026-11-05',
            preliminary: true,
            preliminaryTo: '2026-11-05',
        });
        expect(dto.text.title).toBe('Предварительный отчёт');
        expect(dto.text.periodLabel).toBe('1–5 ноября 2026, месяц не закончен');
        expect(dto.text.base?.startsWith(NOTE_START)).toBe(true);
    });

    it('месячные снапшоты не читаются: предварительный месяц считается напрямую по звонкам', async () => {
        const { job, store, loader } = makeJob();
        await job.execute(preliminaryData(), NOW);
        expect(loader.load).toHaveBeenCalledTimes(1);
        const periodKeyReads = store.findByKeys.mock.calls.filter(
            ([, , filter]) => filter.periodKeys !== undefined,
        );
        expect(periodKeyReads).toHaveLength(0);
    });

    it('сбой источников — error-конверт на две минуты, снапшот не пишется', async () => {
        const { job, store, cache, loader } = makeJob();
        loader.load.mockRejectedValueOnce(new Error('Битрикс недоступен'));
        jest.spyOn(Logger.prototype, 'error').mockImplementation(
            () => undefined,
        );
        await expect(job.execute(preliminaryData(), NOW)).rejects.toThrow(
            'Битрикс недоступен',
        );
        expect(store.upsert).not.toHaveBeenCalled();
        expect(cache.setJson).toHaveBeenCalledWith(
            PRELIMINARY_KEY,
            { status: 'error', message: 'Битрикс недоступен' },
            120,
        );
    });
});

describe('OwnerReportJobUseCase: закрытый период не меняется', () => {
    prepareJobSpec();

    it('снапшот пишется без поля preliminary, кэш — на 30 суток, шапка прежняя', async () => {
        const { job, store, cache } = makeJob();
        const data = closedData('2026-10', '2026-10-01', '2026-10-31');
        const dto = await job.execute(data, NOW);

        expect(store.upsert).toHaveBeenCalledTimes(1);
        expect(store.upsert).toHaveBeenCalledWith(
            expect.objectContaining({ periodKey: '2026-10' }),
            { force: true },
        );
        const payload = store.records[0].payload as Record<string, unknown>;
        expect('preliminary' in payload).toBe(false);
        expect(cache.setJson).toHaveBeenCalledWith(
            data.requestKey,
            { status: 'ready', data: dto },
            30 * 24 * 60 * 60,
        );
        expect(dto.preliminary).toBe(false);
        expect('preliminaryTo' in dto).toBe(false);
        expect(dto.text.title).toBe(
            'Управленческий отчёт по отделу продаж за месяц',
        );
        expect(dto.text.periodLabel).toBe('1–31 октября 2026');
        expect(dto.text.base ?? null).toBeNull();
    });
});
