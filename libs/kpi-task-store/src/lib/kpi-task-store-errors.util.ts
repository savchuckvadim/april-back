import { ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from 'generated/prisma';

/**
 * Коды Prisma «нет таблицы» и «нет колонки»: миграции хранилища задач
 * (kpi_task_facts, kpi_task_sync, open_reloaded_at) на этой базе ещё не
 * применены.
 */
const SCHEMA_MISSING_CODES: readonly string[] = ['P2021', 'P2022'];

/** Ошибка значит «таблиц или колонок хранилища задач в базе нет». */
export const isKpiTaskStoreSchemaMissing = (error: unknown): boolean =>
    error instanceof Prisma.PrismaClientKnownRequestError &&
    SCHEMA_MISSING_CODES.includes(error.code);

export const KPI_TASK_STORE_SCHEMA_MISSING_MESSAGE =
    'Таблицы хранилища задач в базе ещё не созданы или устарели: миграции ' +
    'не применены. Режим задач в базе у порталов должен оставаться ' +
    '«Выключено» до применения миграций.';

/** Админке — 503 с понятным текстом вместо ошибки Prisma. */
export class KpiTaskStoreSchemaMissingException extends ServiceUnavailableException {
    constructor() {
        super(KPI_TASK_STORE_SCHEMA_MISSING_MESSAGE);
    }
}

/** Работа с таблицами хранилища задач: «нет таблиц» → 503, остальное — как было. */
export async function withKpiTaskStoreTables<T>(
    work: () => Promise<T>,
): Promise<T> {
    try {
        return await work();
    } catch (error) {
        if (isKpiTaskStoreSchemaMissing(error)) {
            throw new KpiTaskStoreSchemaMissingException();
        }
        throw error;
    }
}
