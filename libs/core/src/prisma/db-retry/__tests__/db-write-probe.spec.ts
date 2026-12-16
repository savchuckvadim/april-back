import { DbRawQuery, isDbWritable } from '../db-write-probe';
import { dbErrors } from './db-retry.fixtures';

const answering = (rows: unknown): jest.MockedFunction<DbRawQuery> =>
    jest.fn<Promise<unknown>, [TemplateStringsArray]>().mockResolvedValue(rows);

describe('isDbWritable — база принимает запись?', () => {
    it('спрашивает у узла режим «только чтение» одним лёгким запросом', async () => {
        const queryRaw = answering([{ ro: 0 }]);

        await isDbWritable(queryRaw);

        expect(queryRaw).toHaveBeenCalledTimes(1);
        expect(queryRaw.mock.calls[0][0].join('')).toBe(
            'SELECT @@global.read_only AS ro',
        );
    });

    it('обычный узел — да (Prisma отдаёт число как number или bigint)', async () => {
        await expect(isDbWritable(answering([{ ro: 0 }]))).resolves.toBe(true);
        await expect(
            isDbWritable(answering([{ ro: BigInt(0) }])),
        ).resolves.toBe(true);
    });

    it('узел «только чтение» — нет', async () => {
        await expect(isDbWritable(answering([{ ro: 1 }]))).resolves.toBe(false);
        await expect(
            isDbWritable(answering([{ ro: BigInt(1) }])),
        ).resolves.toBe(false);
    });

    it('ответ непонятного вида — база ответила, считаем рабочей', async () => {
        await expect(isDbWritable(answering([]))).resolves.toBe(true);
        await expect(isDbWritable(answering(null))).resolves.toBe(true);
        await expect(isDbWritable(answering([{ other: 1 }]))).resolves.toBe(
            true,
        );
    });

    it('ошибку запроса отдаёт как есть', async () => {
        const error = dbErrors.cantReach();
        const queryRaw = jest
            .fn<Promise<unknown>, [TemplateStringsArray]>()
            .mockRejectedValue(error);

        await expect(isDbWritable(queryRaw)).rejects.toBe(error);
    });
});
