import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
} from '@nestjs/common';
import { DbCleanupService } from '../services/db-cleanup.service';
import { DbCleanupTargetDto } from '../dto/db-tables.dto';
import { DbCleanupTargetEnum } from '../lib/db-cleanup-targets';

const describeResult = (blockReason: string | null): DbCleanupTargetDto => ({
    target: DbCleanupTargetEnum.TELESCOPE,
    label: 'Laravel Telescope',
    description: '',
    tables: [],
    totalBytes: 5_970_000_000,
    approxRows: 9_400_000,
    newestRecordAt: '2024-10-26T00:00:00.000Z',
    blockReason,
});

interface Mocks {
    truncate: jest.Mock<Promise<void>, [readonly string[]]>;
    analyze: jest.Mock<Promise<void>, [readonly string[]]>;
    describe: jest.Mock<Promise<DbCleanupTargetDto>, [DbCleanupTargetEnum]>;
}

const makeService = (
    blockReason: string | null = null,
): { service: DbCleanupService; mocks: Mocks } => {
    const mocks: Mocks = {
        truncate: jest.fn<Promise<void>, [readonly string[]]>(() =>
            Promise.resolve(),
        ),
        analyze: jest.fn<Promise<void>, [readonly string[]]>(() =>
            Promise.resolve(),
        ),
        describe: jest.fn<Promise<DbCleanupTargetDto>, [DbCleanupTargetEnum]>(
            () => Promise.resolve(describeResult(blockReason)),
        ),
    };
    const service = new DbCleanupService(
        { truncate: mocks.truncate, analyze: mocks.analyze } as never,
        { describe: mocks.describe } as never,
    );
    return { service, mocks };
};

const request = { target: DbCleanupTargetEnum.TELESCOPE, confirm: 'telescope' };

describe('DbCleanupService', () => {
    it('неверное подтверждение — ничего не очищает', async () => {
        const { service, mocks } = makeService();

        await expect(
            service.cleanup({ ...request, confirm: 'да' }, 'admin'),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(mocks.truncate).not.toHaveBeenCalled();
    });

    it('свежие записи — отказ 409, таблицы не трогаются', async () => {
        const { service, mocks } = makeService('запись снова включена');

        await expect(service.cleanup(request, 'admin')).rejects.toBeInstanceOf(
            ConflictException,
        );
        expect(mocks.truncate).not.toHaveBeenCalled();
    });

    it('очищает таблицы набора по порядку и обновляет статистику', async () => {
        const { service, mocks } = makeService();

        const result = await service.cleanup(
            { ...request, confirm: ' telescope ' },
            'admin',
        );

        const tables = [
            'telescope_entries_tags',
            'telescope_entries',
            'telescope_monitoring',
        ];
        expect(mocks.truncate).toHaveBeenCalledWith(tables);
        expect(mocks.analyze).toHaveBeenCalledWith(tables);
        expect(result.tables).toEqual(tables);
        expect(result.freedBytes).toBe(5_970_000_000);
    });

    it('сбой обновления статистики не отменяет успешную очистку', async () => {
        const { service, mocks } = makeService();
        mocks.analyze.mockRejectedValueOnce(new Error('timeout'));

        await expect(service.cleanup(request, null)).resolves.toMatchObject({
            target: DbCleanupTargetEnum.TELESCOPE,
        });
    });

    it('нет права DROP — понятная ошибка 403', async () => {
        const { service, mocks } = makeService();
        mocks.truncate.mockRejectedValueOnce(
            new Error("DROP command denied to user 'app'@'%' for table"),
        );

        await expect(service.cleanup(request, 'admin')).rejects.toBeInstanceOf(
            ForbiddenException,
        );
    });

    it('прочие ошибки базы пробрасываются как есть', async () => {
        const { service, mocks } = makeService();
        const failure = new Error('Lock wait timeout exceeded');
        mocks.truncate.mockRejectedValueOnce(failure);

        await expect(service.cleanup(request, 'admin')).rejects.toBe(failure);
    });
});
