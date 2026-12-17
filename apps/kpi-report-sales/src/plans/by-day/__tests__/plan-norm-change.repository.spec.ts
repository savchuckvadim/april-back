import { ConflictException } from '@nestjs/common';
import { Prisma } from 'generated/prisma';
import { PLAN_INDICATOR_CODES } from '../../constants/plan-indicators.const';
import { PLAN_COMMON_NORM_STALE_MESSAGE } from '../constants/plan-norm-common.const';
import type { PlanNormRecord } from '../domain/plan-days.types';
import type { PlanNormChange } from '../domain/plan-norm-common-apply.util';
import type { PlanNormDraft } from '../domain/plan-legacy.util';
import { toNormCreateData } from '../services/plan-days.mapper';
import {
    PLAN_NORM_CHANGE_TX_OPTIONS,
    PlanNormChangeRepository,
} from '../services/plan-norm-change.repository';

/*
 * Изменение норм по нормам из той же транзакции: сначала блокируются
 * строки показателя (FOR UPDATE), затем читаются версии, решение —
 * колбэком, потом удаление и вставка; колбэк бросил или удалилось не
 * всё — откат, в базе ничего не меняется.
 */

const PORTAL_ID = 7n;
const CALLS = PLAN_INDICATOR_CODES.calls_done;
const NOW = new Date('2026-12-17T09:00:00.000Z');

type NormRow = Omit<ReturnType<typeof toNormCreateData>, 'value'> & {
    value: Prisma.Decimal;
};

const draft = (
    userId: number | null,
    validFrom = '2026-12-01',
): PlanNormDraft => ({
    userId,
    code: CALLS,
    unit: 'month',
    value: 30,
    validFrom,
    createdBy: 447,
});

const rowOf = (source: PlanNormDraft): NormRow => {
    const data = toNormCreateData(PORTAL_ID, source, NOW);
    return { ...data, value: new Prisma.Decimal(data.value) };
};

/**
 * kpi_plan_norms в памяти с настоящей транзакцией: изменения видны только
 * после успеха колбэка. `log` — порядок обращений к базе; `lostDelete` —
 * удаление находит строк меньше, чем просили (их уже удалил другой).
 */
function memoryDb(initial: NormRow[], options: { lostDelete?: boolean } = {}) {
    const committed = [...initial];
    const log: string[] = [];
    const locks: { sql: string; values: unknown[] }[] = [];
    const txOf = (staged: NormRow[]) => ({
        $queryRaw: jest.fn(
            (strings: TemplateStringsArray, ...values: unknown[]) => {
                log.push('lock');
                locks.push({ sql: strings.join('?'), values });
                return Promise.resolve([]);
            },
        ),
        kpiPlanNorm: {
            findMany: jest.fn(
                ({ where }: { where: { id?: { in: string[] } } }) => {
                    log.push(where.id ? 'read-created' : 'read');
                    return Promise.resolve(
                        staged.filter(
                            row => !where.id || where.id.in.includes(row.id),
                        ),
                    );
                },
            ),
            deleteMany: jest.fn(
                ({ where }: { where: { id: { in: string[] } } }) => {
                    log.push('delete');
                    const before = staged.length;
                    const rest = staged.filter(
                        row => !where.id.in.includes(row.id),
                    );
                    staged.splice(0, staged.length, ...rest);
                    const count = before - rest.length;
                    return Promise.resolve({
                        count: options.lostDelete ? count - 1 : count,
                    });
                },
            ),
            createMany: jest.fn(
                ({ data }: { data: ReturnType<typeof toNormCreateData>[] }) => {
                    log.push('create');
                    staged.push(
                        ...data.map(row => ({
                            ...row,
                            value: new Prisma.Decimal(row.value),
                        })),
                    );
                    return Promise.resolve({ count: data.length });
                },
            ),
        },
    });
    const txOptions: unknown[] = [];
    const transaction = jest.fn(
        async <T>(
            work: (tx: ReturnType<typeof txOf>) => Promise<T>,
            options?: unknown,
        ): Promise<T> => {
            txOptions.push(options);
            const staged = [...committed];
            const result = await work(txOf(staged));
            committed.splice(0, committed.length, ...staged);
            return result;
        },
    );
    const repository = new PlanNormChangeRepository({
        $transaction: transaction,
    } as never);
    return { committed, log, locks, txOptions, transaction, repository };
}

describe('PlanNormChangeRepository.changeNorms — решение по нормам из транзакции', () => {
    it('блокировка строк показателя → чтение → удаление → вставка; колбэк видит нормы базы; итог — созданные и удалённые', async () => {
        const old = rowOf(draft(25, '2000-01-01'));
        const future = rowOf(draft(31, '2027-02-01'));
        const db = memoryDb([old, future]);
        const seen: PlanNormRecord[][] = [];

        const result = await db.repository.changeNorms(
            PORTAL_ID,
            CALLS,
            (norms): PlanNormChange => {
                seen.push([...norms]);
                return { drafts: [draft(null)], deleteIds: [future.id] };
            },
            NOW,
        );

        expect(db.transaction).toHaveBeenCalledTimes(1);
        expect(db.txOptions).toEqual([
            {
                isolationLevel: 'RepeatableRead',
            },
        ]);
        expect(PLAN_NORM_CHANGE_TX_OPTIONS.isolationLevel).toBe(
            Prisma.TransactionIsolationLevel.RepeatableRead,
        );
        expect(db.log).toEqual([
            'lock',
            'read',
            'delete',
            'create',
            'read-created',
        ]);
        expect(db.locks[0].sql).toContain('FOR UPDATE');
        expect(db.locks[0].values).toEqual([PORTAL_ID, CALLS]);
        expect(seen[0].map(norm => norm.id)).toEqual([old.id, future.id]);
        expect(result.deleted.map(norm => norm.id)).toEqual([future.id]);
        expect(result.created).toEqual([
            expect.objectContaining({ userId: null, validFrom: '2026-12-01' }),
        ]);
        expect(db.committed.map(row => row.userId)).toEqual([25, null]);
    });

    it('колбэк бросил (нормы изменились) — ни удаления, ни вставки, в базе всё как было', async () => {
        const old = rowOf(draft(25, '2000-01-01'));
        const db = memoryDb([old]);

        await expect(
            db.repository.changeNorms(
                PORTAL_ID,
                CALLS,
                () => {
                    throw new ConflictException(PLAN_COMMON_NORM_STALE_MESSAGE);
                },
                NOW,
            ),
        ).rejects.toThrow(PLAN_COMMON_NORM_STALE_MESSAGE);
        expect(db.log).toEqual(['lock', 'read']);
        expect(db.committed).toEqual([old]);
    });

    it('удалилось меньше, чем просили (удалил другой), — 409, откат: ничего не создано и не удалено', async () => {
        const future = rowOf(draft(31, '2027-02-01'));
        const db = memoryDb([future], { lostDelete: true });

        await expect(
            db.repository.changeNorms(
                PORTAL_ID,
                CALLS,
                () => ({ drafts: [draft(null)], deleteIds: [future.id] }),
                NOW,
            ),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(db.log).not.toContain('create');
        expect(db.committed).toEqual([future]);
    });

    it.each(['P2034', 'P2028'])(
        'база откатила транзакцию (%s: взаимная блокировка, конфликт записи или истёк срок) — 409 «нормы изменились», без повтора',
        async code => {
            const db = memoryDb([]);
            db.transaction.mockRejectedValueOnce(
                new Prisma.PrismaClientKnownRequestError(`prisma ${code}`, {
                    code,
                    clientVersion: 'test',
                }),
            );

            const failure = db.repository.changeNorms(
                PORTAL_ID,
                CALLS,
                () => ({ drafts: [draft(null)], deleteIds: [] }),
                NOW,
            );

            await expect(failure).rejects.toBeInstanceOf(ConflictException);
            await expect(failure).rejects.toThrow(
                PLAN_COMMON_NORM_STALE_MESSAGE,
            );
            expect(db.transaction).toHaveBeenCalledTimes(1);
        },
    );

    it('другой сбой базы — наружу как есть', async () => {
        const db = memoryDb([]);
        db.transaction.mockRejectedValueOnce(new Error('Lock wait timeout'));

        await expect(
            db.repository.changeNorms(
                PORTAL_ID,
                CALLS,
                () => ({ drafts: [draft(null)], deleteIds: [] }),
                NOW,
            ),
        ).rejects.toThrow('Lock wait timeout');
    });
});
