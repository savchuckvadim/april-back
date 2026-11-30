import { BadRequestException } from '@nestjs/common';
import { buildOwnerReportKey } from '../owner-report.cache-key.util';
import { AI_OWNER_REPORT_ERRORS } from '../owner-report.const';
import {
    DOMAIN,
    NOW,
    SUPER,
    dto,
    makeUseCase,
    request,
} from './owner-report-preliminary.use-case.fixture';

/**
 * Закрытые периоды при появлении предварительного отчёта: ключ, джоба и
 * срок кэша прежние; сведения о доступном предварительном периоде в ответе;
 * PDF и отправка отказывают только предварительному.
 */

describe('OwnerReportUseCase.lookup: закрытый период не меняется', () => {
    it('ключ без даты, джоба без признака preliminary', async () => {
        const { useCase, queue } = makeUseCase();
        await useCase.lookup(request({ periodKey: '2026-10' }), NOW, SUPER);
        const closedKey = buildOwnerReportKey(DOMAIN, 'month', '2026-10');
        expect(closedKey).not.toContain('preliminary');
        const [, , data, jobId] = queue.dispatch.mock.calls[0] as [
            unknown,
            unknown,
            Record<string, unknown>,
            string,
        ];
        expect(jobId).toBe(closedKey);
        expect(data).toMatchObject({ to: '2026-10-31', requestKey: closedKey });
        expect('preliminary' in data).toBe(false);
    });

    it('снапшот читается, кэшируется на 30 суток; в ответе — актуальный предварительный период', async () => {
        const { useCase, cache, reader } = makeUseCase({
            stored: dto('2026-10'),
        });
        const result = await useCase.lookup(
            request({ periodKey: '2026-10' }),
            NOW,
            SUPER,
        );
        expect(reader.read).toHaveBeenCalledWith(DOMAIN, 'month', '2026-10');
        expect(cache.setJson).toHaveBeenCalledWith(
            buildOwnerReportKey(DOMAIN, 'month', '2026-10'),
            { status: 'ready', data: dto('2026-10') },
            30 * 24 * 60 * 60,
        );
        expect(result).toMatchObject({
            status: 'ready',
            data: {
                periodKey: '2026-10',
                preliminaryPeriod: { periodKey: '2026-11', to: '2026-11-05' },
            },
        });
    });

    it('первого числа предварительного периода нет — preliminaryPeriod = null', async () => {
        const { useCase } = makeUseCase({
            cached: { status: 'ready', data: dto('2026-10') },
        });
        const result = await useCase.lookup(
            request({ periodKey: '2026-10' }),
            new Date('2026-11-01T09:00:00Z'),
            SUPER,
        );
        expect(result).toMatchObject({
            status: 'ready',
            data: { preliminaryPeriod: null },
        });
    });
});

describe('OwnerReportUseCase.resolveClosedBounds: PDF и отправка', () => {
    it('предварительный период — 400 с понятным текстом', async () => {
        const { useCase } = makeUseCase();
        await expect(
            useCase.resolveClosedBounds(request(), NOW),
        ).rejects.toThrow('PDF и отправка доступны после окончания месяца');
        await expect(
            useCase.resolveClosedBounds(request(), NOW),
        ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('закрытый период и «пусто — последний закрытый» — границы как раньше', async () => {
        const { useCase } = makeUseCase();
        expect(
            await useCase.resolveClosedBounds(
                request({ periodKey: '2026-10' }),
                NOW,
            ),
        ).toMatchObject({
            periodKey: '2026-10',
            from: '2026-10-01',
            to: '2026-10-31',
            preliminary: false,
        });
        expect(
            await useCase.resolveClosedBounds(
                request({ periodKey: undefined }),
                NOW,
            ),
        ).toMatchObject({ periodKey: '2026-10', preliminary: false });
    });

    it('остальные отказы те же: чужой ключ и незакрытый квартал', async () => {
        const { useCase } = makeUseCase();
        await expect(
            useCase.resolveClosedBounds(
                request({ kind: 'quarter', periodKey: '2026-Q4' }),
                NOW,
            ),
        ).rejects.toThrow(AI_OWNER_REPORT_ERRORS.periodOpen);
        await expect(
            useCase.resolveClosedBounds(request({ periodKey: '2026-Q4' }), NOW),
        ).rejects.toThrow(AI_OWNER_REPORT_ERRORS.periodKey);
    });
});
