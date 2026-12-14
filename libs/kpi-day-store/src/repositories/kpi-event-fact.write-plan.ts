/**
 * Подготовка записи по разнице: повторы элементов, условия выборки лежащих
 * строк, ключи и отпечатки прочитанного, дни изменений. Чистые функции.
 */
import type { Prisma } from 'generated/prisma';
import { KPI_EVENT_FACT_WRITE_CHUNK } from '../constants/kpi-day-store.const';
import { dbToIsoDay } from '../lib/kpi-db-date.util';
import type {
    KpiDayDiffPlan,
    KpiDayDiffRow,
    KpiDayStoredRow,
} from '../lib/kpi-day-diff.util';
import { chunked } from '../lib/kpi-chunk.util';
import type { KpiEventFactInput } from '../types/kpi-event-fact.type';
import {
    fingerprintOf,
    toWritten,
    type KpiEventFactWritten,
} from './kpi-event-fact.rows';

/** Повторы одного элемента в выгрузке — последний выигрывает. */
export function uniqueByElement(facts: readonly KpiEventFactInput[]): {
    unique: KpiEventFactInput[];
    duplicates: number;
} {
    const byElement = new Map<number, KpiEventFactInput>();
    for (const fact of facts) byElement.set(fact.elementId, fact);
    return {
        unique: [...byElement.values()],
        duplicates: facts.length - byElement.size,
    };
}

/**
 * Условия выборки лежащих строк: строки дня (если пишется день) и строки
 * прочитанных элементов (переезд с другого дня); первый кусок id идёт
 * вместе с днём — у обычного дня это ровно один select.
 */
export function storedWheres(
    portalId: bigint,
    eventDay: Date | null,
    elementIds: readonly bigint[],
): Prisma.KpiEventFactWhereInput[] {
    const idChunks = chunked(elementIds, KPI_EVENT_FACT_WRITE_CHUNK);
    if (!idChunks.length) return eventDay ? [{ portalId, eventDay }] : [];
    return idChunks.map((ids, index) =>
        index === 0 && eventDay
            ? { portalId, OR: [{ eventDay }, { elementId: { in: ids } }] }
            : { portalId, elementId: { in: ids } },
    );
}

/** Прочитанные записи → строки с ключом и отпечатком. */
export function readRows(
    facts: readonly KpiEventFactInput[],
): KpiDayDiffRow<KpiEventFactWritten>[] {
    return facts.map(fact => {
        const row = toWritten(fact);
        return {
            elementId: row.elementId,
            fingerprint: fingerprintOf(row),
            row,
        };
    });
}

/**
 * Дни, у которых поменялся состав строк: дни новых и изменившихся строк,
 * прежние дни обновлённых (переезд) и записываемый день, если в нём удаляли.
 */
export function changedDaysOf(
    plan: KpiDayDiffPlan<KpiEventFactWritten>,
    stored: readonly KpiDayStoredRow[],
    writtenDay: string | null,
): string[] {
    const storedDay = new Map(stored.map(row => [row.elementId, row.day]));
    const days = new Set<string>();
    for (const row of [...plan.insert, ...plan.update]) {
        days.add(dbToIsoDay(row.eventDay));
    }
    for (const row of plan.update) {
        const previous = storedDay.get(row.elementId);
        if (previous) days.add(previous);
    }
    if (writtenDay && plan.deleteElementIds.length) days.add(writtenDay);
    return [...days].sort();
}
