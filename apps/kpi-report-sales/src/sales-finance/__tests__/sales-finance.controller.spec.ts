import { QueueDispatcherService } from '@/modules/queue/dispatch/queue-dispatcher.service';
import { QueueNames } from '@/modules/queue/constants/queue-names.enum';
import { JobNames } from '@/modules/queue/constants/job-names.enum';
import { SalesFinanceCacheService } from '../cache/sales-finance-cache.service';
import { SalesFinanceController } from '../sales-finance.controller';
import { ClosedSalesRequestDto } from '../dto/closed-sales-request.dto';
import { HotClientsRequestDto } from '../dto/hot-clients-request.dto';
import type { EventTagTitlesReader } from '../../report/services/event-tag-titles.reader';

function makeMocks(cachedValue: unknown = null) {
    const queue = {
        dispatch: jest.fn().mockResolvedValue(undefined),
    } as unknown as QueueDispatcherService & { dispatch: jest.Mock };
    const cache = {
        getJson: jest.fn().mockResolvedValue(cachedValue),
        resetByPattern: jest.fn().mockResolvedValue(5),
    } as unknown as SalesFinanceCacheService & {
        getJson: jest.Mock;
        resetByPattern: jest.Mock;
    };
    const titles = {
        read: jest.fn().mockResolvedValue({ sale_src_xo: 'ХО' }),
    };
    return {
        queue,
        cache,
        titles,
        controller: new SalesFinanceController(
            queue,
            cache,
            titles as unknown as EventTagTitlesReader,
        ),
    };
}

const closedDto: ClosedSalesRequestDto = {
    domain: 'april.bitrix24.ru',
    socketId: 'sock_1',
    filters: {
        assignedIds: [10, 20],
        dateFrom: '2026-01-01',
        dateTo: '2026-06-30',
    },
};

const hotDto: HotClientsRequestDto = {
    domain: 'april.bitrix24.ru',
    threshold: 'document',
};

describe('SalesFinanceController', () => {
    it('cache hit → status ready с данными, очередь не трогается', async () => {
        const report = { totals: { dealsCount: 1 }, employees: [] };
        const { controller, queue } = makeMocks(report);

        const response = await controller.getClosedSales(closedDto);

        expect(response.status).toBe('ready');
        expect(response.data).toBe(report);
        expect(queue.dispatch).not.toHaveBeenCalled();
    });

    it('cache hit: в кэше итога — только коды, названия источников — на выдаче', async () => {
        const report = {
            totals: { dealsCount: 1 },
            employees: [
                {
                    deals: [
                        {
                            id: 1,
                            saleSourceCodes: ['sale_src_xo', 'old'],
                            saleSourceNames: [],
                        },
                    ],
                },
            ],
        };
        const { controller, titles } = makeMocks(report);

        const response = await controller.getClosedSales(closedDto);

        expect(titles.read).toHaveBeenCalledWith('april.bitrix24.ru');
        expect(response.data?.employees[0].deals[0].saleSourceNames).toEqual([
            'ХО',
            'old',
        ]);
        // Сам кэш не мутируется.
        expect(report.employees[0].deals[0].saleSourceNames).toEqual([]);
    });

    it('cache miss → dispatch с верными Queue/JobNames и status queued', async () => {
        const { controller, queue } = makeMocks(null);

        const response = await controller.getClosedSales(closedDto);

        expect(response).toEqual({ status: 'queued' });
        expect(queue.dispatch).toHaveBeenCalledWith(
            QueueNames.SALES_KPI_REPORT,
            JobNames.SALES_FINANCE_CLOSED_SALES,
            expect.objectContaining({
                domain: closedDto.domain,
                socketId: 'sock_1',
                forceRefresh: false,
                filters: closedDto.filters,
            }),
            // jobId = ключ результата — дедуп повторных кликов
            expect.stringContaining(closedDto.domain) as string,
            { removeOnComplete: true, removeOnFail: true },
        );
    });

    it('forceRefresh → кэш не читается, сразу dispatch', async () => {
        const { controller, queue, cache } = makeMocks({ some: 'cached' });

        const response = await controller.getClosedSales({
            ...closedDto,
            forceRefresh: true,
        });

        expect(cache.getJson).not.toHaveBeenCalled();
        expect(response.status).toBe('queued');
        expect(queue.dispatch).toHaveBeenCalledTimes(1);
    });

    it('hot-clients: miss → dispatch с JobNames.SALES_FINANCE_HOT_CLIENTS', async () => {
        const { controller, queue } = makeMocks(null);

        const response = await controller.getHotClients(hotDto);

        expect(response).toEqual({ status: 'queued' });
        expect(queue.dispatch).toHaveBeenCalledWith(
            QueueNames.SALES_KPI_REPORT,
            JobNames.SALES_FINANCE_HOT_CLIENTS,
            expect.objectContaining({ threshold: 'document' }),
            expect.stringContaining('hot') as string,
            { removeOnComplete: true, removeOnFail: true },
        );
    });

    it('cache reset возвращает deletedCount и паттерн', async () => {
        const { controller, cache } = makeMocks();

        const response = await controller.resetCache({
            domain: 'april.bitrix24.ru',
            scope: 'closed',
        });

        expect(cache.resetByPattern).toHaveBeenCalledWith(
            'sales-finance:v9:april.bitrix24.ru:closed:*',
        );
        expect(response).toEqual({
            deletedCount: 5,
            pattern: 'sales-finance:v9:april.bitrix24.ru:closed:*',
        });
    });

    it('cache reset без scope чистит весь домен', async () => {
        const { controller, cache } = makeMocks();

        await controller.resetCache({ domain: 'd.ru' });

        expect(cache.resetByPattern).toHaveBeenCalledWith(
            'sales-finance:v9:d.ru:*',
        );
    });
});
