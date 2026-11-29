import { BadRequestException } from '@nestjs/common';
import { OwnerReportUseCase } from '../../domain/use-cases/owner-report.use-case';
import { AiAnalyticsOwnerReportController } from '../ai-analytics-owner-report.controller';

/**
 * PDF и «Отправить себе»: для предварительного отчёта (месяц не закончен)
 * отказ, для закрытого периода — как раньше.
 */

const DOMAIN = 'test.bitrix24.ru';
const PDF_REFUSAL = 'PDF и отправка доступны после окончания месяца';

const makeController = () => {
    const access = {
        resolve: jest.fn().mockResolvedValue({}),
        assertLeader: jest.fn(),
    };
    const settings = {
        load: jest
            .fn()
            .mockResolvedValue({ calendar: { timeZone: 'Europe/Moscow' } }),
    };
    const useCase = new OwnerReportUseCase(
        settings as never,
        {} as never,
        {} as never,
        {} as never,
    );
    const reader = {
        read: jest
            .fn()
            .mockResolvedValue({ kind: 'month', periodKey: '2026-10' }),
    };
    const pdfService = {
        render: jest.fn().mockResolvedValue({
            filename: 'report.pdf',
            buffer: Buffer.from('pdf'),
        }),
    };
    const delivery = {
        execute: jest.fn().mockResolvedValue({ status: 'sent' }),
    };
    const controller = new AiAnalyticsOwnerReportController(
        access as never,
        useCase,
        reader as never,
        pdfService as never,
        settings as never,
        delivery as never,
    );
    const res = { setHeader: jest.fn(), end: jest.fn() };
    return { controller, reader, pdfService, delivery, res };
};

const request = (periodKey: string) =>
    ({
        domain: DOMAIN,
        requesterUserId: '447',
        kind: 'month',
        periodKey,
    }) as never;

describe('AiAnalyticsOwnerReportController: предварительный отчёт', () => {
    beforeEach(() => {
        jest.useFakeTimers({ now: new Date('2026-11-06T09:00:00Z') });
    });
    afterEach(() => jest.useRealTimers());

    it('PDF предварительного — отказ, снапшот не читается и PDF не рисуется', async () => {
        const { controller, reader, pdfService, res } = makeController();
        await expect(
            controller.pdf(request('2026-11'), res as never),
        ).rejects.toThrow(PDF_REFUSAL);
        await expect(
            controller.pdf(request('2026-11'), res as never),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(reader.read).not.toHaveBeenCalled();
        expect(pdfService.render).not.toHaveBeenCalled();
        expect(res.end).not.toHaveBeenCalled();
    });

    it('«Отправить себе» для предварительного — отказ, выпуск не запускается', async () => {
        const { controller, delivery } = makeController();
        await expect(controller.send(request('2026-11'))).rejects.toThrow(
            PDF_REFUSAL,
        );
        expect(delivery.execute).not.toHaveBeenCalled();
    });

    it('PDF закрытого периода — как раньше', async () => {
        const { controller, reader, pdfService, res } = makeController();
        await controller.pdf(request('2026-10'), res as never);
        expect(reader.read).toHaveBeenCalledWith(DOMAIN, 'month', '2026-10');
        expect(pdfService.render).toHaveBeenCalledTimes(1);
        expect(res.end).toHaveBeenCalledTimes(1);
    });

    it('«Отправить себе» закрытого периода — как раньше: выпуск по ключу и дате портала', async () => {
        const { controller, delivery } = makeController();
        const result = await controller.send(request('2026-10'));
        expect(delivery.execute).toHaveBeenCalledWith(
            expect.objectContaining({
                domain: DOMAIN,
                kind: 'month',
                periodKey: '2026-10',
                date: '2026-11-06',
            }),
            expect.any(Date),
        );
        expect(result).toMatchObject({
            status: 'ready',
            requestKey: `${DOMAIN}:owner-report-send:month:2026-10`,
        });
    });
});
