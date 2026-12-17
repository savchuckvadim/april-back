import { Prisma } from 'generated/prisma';
import { PLAN_INDICATOR_CODES } from '../../constants/plan-indicators.const';
import type { PlanNormDraft } from '../domain/plan-legacy.util';
import { PlanDaysRepository } from '../services/plan-days.repository';
import { toNormCreateData } from '../services/plan-days.mapper';

const PORTAL_ID = 7n;
const CALLS = PLAN_INDICATOR_CODES.calls_done;
const NOW = new Date('2026-12-17T09:00:00.000Z');

type NormCreateData = ReturnType<typeof toNormCreateData>;
type NormRow = Omit<NormCreateData, 'value'> & {
    value: Prisma.Decimal;
};

interface NormsWhere {
    portalId: bigint;
    id: { in: string[] };
}

const draft = (userId: number | null): PlanNormDraft => ({
    userId,
    code: CALLS,
    unit: 'month',
    value: 80.5,
    validFrom: '2026-12-01',
    createdBy: 447,
});

/**
 * kpi_plan_norms в памяти с настоящей транзакцией: изменения колбэка видны
 * только после его успеха, исключение — откат. `failInsert` — база
 * отказывает на вставке; `foreignCode` — прочитанная строка с чужим кодом.
 */
function memoryNorms(
    options: { failInsert?: boolean; foreignCode?: boolean } = {},
) {
    const committed: NormRow[] = [];
    const txOf = (staged: NormRow[]) => ({
        kpiPlanNorm: {
            createMany: jest.fn(({ data }: { data: NormCreateData[] }) => {
                if (options.failInsert) {
                    return Promise.reject(new Error('Lock wait timeout'));
                }
                staged.push(
                    ...data.map(row => ({
                        ...row,
                        value: new Prisma.Decimal(row.value),
                    })),
                );
                return Promise.resolve({ count: data.length });
            }),
            findMany: jest.fn(({ where }: { where: NormsWhere }) =>
                Promise.resolve(
                    staged
                        .filter(
                            row =>
                                row.portalId === where.portalId &&
                                where.id.in.includes(row.id),
                        )
                        .reverse()
                        .map(row =>
                            options.foreignCode
                                ? { ...row, indicatorCode: 'nope' }
                                : row,
                        ),
                ),
            ),
        },
    });
    const transaction = jest.fn(
        async <T>(
            work: (tx: ReturnType<typeof txOf>) => Promise<T>,
        ): Promise<T> => {
            const staged = [...committed];
            const result = await work(txOf(staged));
            committed.splice(0, committed.length, ...staged);
            return result;
        },
    );
    const repository = new PlanDaysRepository({
        $transaction: transaction,
    } as never);
    return { committed, transaction, repository };
}

describe('PlanDaysRepository.createNormVersions — версии норм одной транзакцией', () => {
    it('все версии — одной транзакцией и одной вставкой; ответ в порядке черновиков (не в порядке чтения)', async () => {
        const db = memoryNorms();

        const records = await db.repository.createNormVersions(
            PORTAL_ID,
            [draft(31), draft(25), draft(40)],
            NOW,
        );

        expect(db.transaction).toHaveBeenCalledTimes(1);
        expect(db.committed).toHaveLength(3);
        expect(records.map(record => record.userId)).toEqual([31, 25, 40]);
        expect(records.map(record => record.id)).toEqual(
            db.committed.map(row => row.id),
        );
        expect(records[0]).toEqual(
            expect.objectContaining({
                code: CALLS,
                unit: 'month',
                value: 80.5,
                validFrom: '2026-12-01',
                createdBy: 447,
                createdAt: NOW.getTime(),
            }),
        );
    });

    it('база отказала на вставке — ни одной версии (откат), ошибка наружу', async () => {
        const db = memoryNorms({ failInsert: true });

        await expect(
            db.repository.createNormVersions(
                PORTAL_ID,
                [draft(25), draft(31)],
                NOW,
            ),
        ).rejects.toThrow('Lock wait timeout');
        expect(db.committed).toEqual([]);
    });

    it('записанная версия не читается как норма (чужой код) — откат всех, а не половина', async () => {
        const db = memoryNorms({ foreignCode: true });

        await expect(
            db.repository.createNormVersions(
                PORTAL_ID,
                [draft(25), draft(31)],
                NOW,
            ),
        ).rejects.toThrow('неизвестным кодом');
        expect(db.committed).toEqual([]);
    });

    it('«для всех» — одна версия с userId null', async () => {
        const db = memoryNorms();

        const [record] = await db.repository.createNormVersions(
            PORTAL_ID,
            [draft(null)],
            NOW,
        );

        expect(record.userId).toBeNull();
        expect(db.committed).toHaveLength(1);
    });
});
