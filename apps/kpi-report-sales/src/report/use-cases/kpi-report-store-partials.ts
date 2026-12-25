import {
    storedReportCounts,
    type StoredReportFacts,
} from '../../day-store/lib/stored-report.util';
import type { ReportData } from '../../shared/dto/kpi.dto';
import type { BXUserDto } from '../dto/kpi-report-request.dto';
import type { ReportColumnsPlan } from '../lib/report-columns-plan.util';
import { REPORT_TASKS_OVERDUE_COLUMN } from '../lib/report-extra-columns.util';
import { buildReportRow } from '../lib/report-row.util';
import { hasTasksOverdueColumn } from './kpi-report-extras.loader';
import type { KpiReportPartials } from './kpi-report-partials';

/** Число «Просрочено (задачи)» по сотрудникам (userId → задач). */
type OverdueCounts = ReadonlyMap<string, number>;

/** Карта «Просрочено (задачи)», пока число не посчитано (0-заглушка). */
const NO_OVERDUE: OverdueCounts = new Map();

/** Строки отчёта из хранилища: числа строк хранилища и карта просрочек. */
export function storedReportRows(
    departament: readonly BXUserDto[],
    plan: ReportColumnsPlan,
    facts: StoredReportFacts,
    overdue: OverdueCounts,
): ReportData[] {
    const countsOf = storedReportCounts(plan, facts);
    return departament.map(user =>
        buildReportRow(user, plan.columns, {
            ...countsOf(user.ID),
            tasksOverdueCount: () => overdue.get(String(user.ID)) ?? 0,
        }),
    );
}

/** Что нужно промежуточным ответам пути хранилища. */
export interface KpiReportStorePartialsInput {
    departament: readonly BXUserDto[];
    plan: ReportColumnsPlan;
    /** Промежуточные ответы расчёта; нет или выключены — ничего. */
    partials?: KpiReportPartials;
    /** «Просрочено (задачи)» берётся из базы задач (`KpiTaskStoreRun`). */
    tasksOverdueFromStore: () => Promise<boolean>;
}

/**
 * Промежуточные ответы отчёта из хранилища (контракт partial, задача 7
 * плана первой загрузки):
 *  - 1б, `provisional`: идущая дочитка дольше ~3 с — строки на момент
 *    последней удачной дочитки, `dataAsOf` — её время;
 *  - П4, `beforeFinal`: строки свежие, а «Просрочено (задачи)» ещё
 *    читается из Битрикса (хранилище задач не `on`, база не готова) —
 *    первые цифры без неё: колонка в `pending` (на экране «…»), итог — с
 *    ней. Из базы задач (`on`: миллисекунды) — первые цифры её ждут, и
 *    промежуточного ради неё нет; уже прочитана (кэш закрытых месяцев) —
 *    тоже.
 * Ячейки колонки из `pending` в строках — 0-заглушка: число не показывают.
 * Решение «из базы задач» — счёта хранилища задач, здесь не повторяется.
 * Выключены (клиент без `progressive`) — ничего. Не Injectable: живёт один
 * расчёт.
 */
export class KpiReportStorePartials {
    private readonly hasOverdue: boolean;
    private overdueRead = false;

    constructor(
        private readonly input: KpiReportStorePartialsInput,
        private readonly overdue: Promise<OverdueCounts>,
    ) {
        this.hasOverdue = hasTasksOverdueColumn(input.plan.columns);
        void overdue.then(
            () => (this.overdueRead = true),
            () => undefined,
        );
    }

    /** Клиент показывает промежуточные ответы. */
    get enabled(): boolean {
        return this.input.partials?.enabled === true;
    }

    /** 1б: строки на момент последней удачной дочитки (`asOf`). */
    async provisional(facts: StoredReportFacts, asOf: Date): Promise<void> {
        const counts = (await this.overduePending())
            ? null
            : await this.overdue.catch(() => null);
        await this.publish(facts, counts, asOf.toISOString());
    }

    /** Строки свежие, колонка задач ещё из Битрикса — первые цифры без неё. */
    async beforeFinal(facts: StoredReportFacts): Promise<void> {
        if (!this.enabled || !(await this.overduePending())) return;
        await this.publish(facts, null, null);
    }

    /** Колонка есть, ещё не прочитана и придёт не из базы задач. */
    private async overduePending(): Promise<boolean> {
        if (!this.hasOverdue || this.overdueRead) return false;
        return !(await this.input.tasksOverdueFromStore());
    }

    /** Промежуточный ответ: нет карты просрочек — колонка в `pending`. */
    private async publish(
        facts: StoredReportFacts,
        overdue: OverdueCounts | null,
        dataAsOf: string | null,
    ): Promise<void> {
        const { departament, plan, partials } = this.input;
        await partials?.publish({
            report: storedReportRows(
                departament,
                plan,
                facts,
                overdue ?? NO_OVERDUE,
            ),
            dataAsOf,
            pending: overdue ? [] : [REPORT_TASKS_OVERDUE_COLUMN.innerCode],
        });
    }
}
