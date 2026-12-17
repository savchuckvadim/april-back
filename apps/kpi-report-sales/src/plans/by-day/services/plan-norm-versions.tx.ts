import type { Prisma } from 'generated/prisma';
import type { PlanNormRecord } from '../domain/plan-days.types';
import type { PlanNormDraft } from '../domain/plan-legacy.util';
import { toNormCreateData, toNormRecord } from './plan-days.mapper';

/** Транзакция Prisma — то, что нужно записи версий норм. */
export type PlanNormVersionsTx = Pick<Prisma.TransactionClient, 'kpiPlanNorm'>;

/**
 * Новые версии норм внутри транзакции (старые остаются — история): одна
 * вставка, записанные читаются тут же и отдаются в порядке черновиков.
 * Какая-то не записалась или записалась с чужим кодом — ошибка: вызывающая
 * транзакция откатывает все.
 */
export async function createNormVersionsIn(
    tx: PlanNormVersionsTx,
    portalId: bigint,
    drafts: readonly PlanNormDraft[],
    now: Date,
): Promise<PlanNormRecord[]> {
    const data = drafts.map(draft => toNormCreateData(portalId, draft, now));
    const ids = data.map(row => row.id);
    await tx.kpiPlanNorm.createMany({ data });
    const rows = await tx.kpiPlanNorm.findMany({
        where: { portalId, id: { in: ids } },
    });
    const byId = new Map(rows.map(row => [row.id, row]));
    return ids.map(id => {
        const row = byId.get(id);
        const record = row ? toNormRecord(row) : null;
        if (!record) {
            throw new Error(
                `Норма ${id} не записана или записана с неизвестным кодом`,
            );
        }
        return record;
    });
}
