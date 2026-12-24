/**
 * Строка хранилища задач группы обзвона (kpi_task_facts) — и то, что пишет
 * загрузка, и то, что читают потребители. Только номера, даты и статус:
 * названий, описаний и привязок CRM нет (решение владельца 18.12.2026).
 * Даты — моменты времени (UTC), без сдвига пояса.
 */
export interface KpiTaskFactRow {
    /** id задачи в Битриксе. */
    taskId: number;
    groupId: number | null;
    responsibleId: number | null;
    /** REAL_STATUS числом (закрытые — KPI_TASK_CLOSED_STATUSES). */
    status: number;
    /** CREATED_DATE. */
    createdAt: Date | null;
    /** DEADLINE. */
    deadlineAt: Date | null;
    /** CLOSED_DATE. */
    closedAt: Date | null;
    /** CHANGED_DATE — по нему идёт дочитка. */
    changedAt: Date | null;
}

/**
 * Границы одной выборки (как `KpiTasksRange` фильтра Битрикса, но
 * моментами UTC): `…From` — включительно (`>=`), `…To` — исключительно
 * (`<`). Пустая дата в строке под условие не попадает (как в Битриксе и
 * SQL). Не задано — без границы.
 */
export interface KpiTaskFactRange {
    deadlineFrom?: Date;
    deadlineTo?: Date;
    createdTo?: Date;
    closedFrom?: Date;
    closedTo?: Date;
    changedFrom?: Date;
    /** Только открытые (статус не из закрытых). */
    openOnly?: boolean;
    /** Только закрытые («ждёт контроля» и «завершена»). */
    closedOnly?: boolean;
}

/**
 * Выборка потребителя: задачи группы портала, у выбранных ответственных,
 * попавшие хотя бы в одну из выборок (ИЛИ).
 */
export interface KpiTaskFactQuery {
    portalId: bigint;
    /** Группа обзвона, по которой считают (строки другой группы мимо). */
    groupId: number;
    /** Ответственные; не задано — все (прогрев истории), пусто — ничего. */
    responsibleIds?: readonly number[];
    /** Выборки через ИЛИ; пусто — ничего. */
    ranges: readonly KpiTaskFactRange[];
}

/** Итог записи пачки задач (по разнице с лежащими строками). */
export interface KpiTaskWriteResult {
    inserted: number;
    updated: number;
    /** Строки, совпавшие с лежащими, — в базу не писались. */
    unchanged: number;
    /** Повторы одной задачи во входе (выигрывает последний). */
    duplicates: number;
}

/** Числа хранилища портала для админки. */
export interface KpiTaskFactStats {
    /** Строк портала. */
    rows: number;
    /** Открытых (статус не из закрытых). */
    open: number;
    /** Открытых со сроком раньше «сейчас». */
    overdueNow: number;
}
