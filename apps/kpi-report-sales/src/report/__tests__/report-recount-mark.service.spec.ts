import { Logger } from '@nestjs/common';
import { ReportRecountMarkService } from '../cache/report-recount-mark.service';

const KEY = 'kpi-report:recount:kpi-report:example.bitrix24.ru:v3:result:k';

const setup = (exists: () => Promise<number> = () => Promise.resolve(1)) => {
    const client = {
        set: jest.fn(() => Promise.resolve('OK')),
        exists: jest.fn(exists),
        del: jest.fn(() => Promise.resolve(1)),
    };
    const service = new ReportRecountMarkService({
        getClient: () => client,
    } as never);
    return { service, client };
};

describe('ReportRecountMarkService: отметка «идёт пересчёт»', () => {
    afterEach(() => jest.restoreAllMocks());

    it('ставится на ключ результата с TTL 10 минут, читается и снимается', async () => {
        const { service, client } = setup();
        await service.mark('kpi-report', 'example.bitrix24.ru', 'v3:result:k');
        expect(client.set).toHaveBeenCalledWith(KEY, '1', 'PX', 600_000);
        await expect(
            service.isMarked(
                'kpi-report',
                'example.bitrix24.ru',
                'v3:result:k',
            ),
        ).resolves.toBe(true);
        await service.clear('kpi-report', 'example.bitrix24.ru', 'v3:result:k');
        expect(client.del).toHaveBeenCalledWith(KEY);
    });

    it('сбой чтения — «отметки нет» (как раньше), warn', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const { service } = setup(() =>
            Promise.reject(new Error('Redis недоступен')),
        );
        await expect(
            service.isMarked(
                'kpi-report',
                'example.bitrix24.ru',
                'v3:result:k',
            ),
        ).resolves.toBe(false);
        expect(warn).toHaveBeenCalled();
    });
});
