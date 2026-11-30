import { BadRequestException } from '@nestjs/common';
import { AiAnalyticsOwnerReportController } from '../ai-analytics-owner-report.controller';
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
 * Кому доступен предварительный отчёт (месяц не закончен): только
 * суперпользователю вендора. Клиенту ключ текущего месяца даёт отказ как у
 * любого незакрытого периода, а в ответе по закрытому периоду нет сведений
 * о предварительном — пункт в списке периодов у него не появляется.
 */

describe('OwnerReportUseCase.lookup: предварительный отчёт без разрешения', () => {
    it('ключ текущего месяца — 400 «период не закончился»; кэш, снапшот и очередь не трогаются', async () => {
        for (const options of [undefined, {}, { allowPreliminary: false }]) {
            const { useCase, cache, queue, reader } = makeUseCase({
                cached: {
                    status: 'ready',
                    data: { ...dto(), preliminary: true },
                },
            });
            const call = () =>
                options === undefined
                    ? useCase.lookup(request(), NOW)
                    : useCase.lookup(request(), NOW, options);

            await expect(call()).rejects.toBeInstanceOf(BadRequestException);
            await expect(call()).rejects.toThrow(
                AI_OWNER_REPORT_ERRORS.periodOpen,
            );
            expect(cache.getJson).not.toHaveBeenCalled();
            expect(reader.read).not.toHaveBeenCalled();
            expect(queue.dispatch).not.toHaveBeenCalled();
        }
    });

    it('forceRefresh не обходит запрет: джоба не ставится', async () => {
        const { useCase, queue } = makeUseCase();

        await expect(
            useCase.lookup(request({ forceRefresh: true }), NOW),
        ).rejects.toThrow(AI_OWNER_REPORT_ERRORS.periodOpen);
        expect(queue.dispatch).not.toHaveBeenCalled();
    });

    it('закрытый период из кэша и из снапшота отдаётся как раньше, но без сведений о предварительном', async () => {
        const cached = makeUseCase({
            cached: { status: 'ready', data: dto('2026-10') },
        });
        const stored = makeUseCase({ stored: dto('2026-10') });

        for (const { useCase } of [cached, stored]) {
            expect(
                await useCase.lookup(request({ periodKey: '2026-10' }), NOW),
            ).toMatchObject({
                status: 'ready',
                requestKey: buildOwnerReportKey(DOMAIN, 'month', '2026-10'),
                data: { periodKey: '2026-10', preliminaryPeriod: null },
            });
        }
    });

    it('тот же закрытый период суперпользователю — со сведениями о предварительном (кэш общий, ответ разный)', async () => {
        const { useCase } = makeUseCase({
            cached: { status: 'ready', data: dto('2026-10') },
        });

        expect(
            await useCase.lookup(request({ periodKey: '2026-10' }), NOW, SUPER),
        ).toMatchObject({
            data: {
                preliminaryPeriod: { periodKey: '2026-11', to: '2026-11-05' },
            },
        });
    });
});

describe('AiAnalyticsOwnerReportController.get: кому разрешён предварительный отчёт', () => {
    const makeController = (access: Record<string, unknown>) => {
        const accessService = {
            resolve: jest.fn().mockResolvedValue(access),
            assertLeader: jest.fn(),
        };
        const ownerReport = {
            lookup: jest.fn().mockResolvedValue({
                status: 'queued',
                requestKey: 'key',
                jobId: 'key',
            }),
        };
        const controller = new AiAnalyticsOwnerReportController(
            accessService as never,
            ownerReport as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
        );
        return { controller, ownerReport, accessService };
    };

    it('суперпользователь вендора — разрешён', async () => {
        const { controller, ownerReport } = makeController({
            role: 'cup',
            visibleManagerIds: null,
            isSuperUser: true,
        });

        await controller.get(request());

        expect(ownerReport.lookup).toHaveBeenCalledWith(
            expect.objectContaining({ domain: DOMAIN }),
            expect.any(Date),
            { allowPreliminary: true },
        );
    });

    it('руководитель портала (клиент) — не разрешён, права руководителя проверяются как раньше', async () => {
        for (const access of [
            { role: 'cup', visibleManagerIds: null },
            { role: 'op', visibleManagerIds: null, isSuperUser: false },
        ]) {
            const { controller, ownerReport, accessService } =
                makeController(access);

            await controller.get(request());

            expect(accessService.assertLeader).toHaveBeenCalledTimes(1);
            expect(ownerReport.lookup).toHaveBeenCalledWith(
                expect.anything(),
                expect.any(Date),
                { allowPreliminary: false },
            );
        }
    });
});
