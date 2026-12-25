import {
    storedReportCounts,
    type StoredReportFacts,
} from '../../day-store/lib/stored-report.util';
import type { ReportData } from '../../shared/dto/kpi.dto';
import type { KpiReportPendingColumn } from '../constants/report-progressive.const';
import type { BXUserDto } from '../dto/kpi-report-request.dto';
import type { ReportColumnsPlan } from '../lib/report-columns-plan.util';
import { REPORT_DUE_INNER_CODES } from '../lib/report-due.util';
import { REPORT_TASKS_OVERDUE_COLUMN } from '../lib/report-extra-columns.util';
import { buildReportRow } from '../lib/report-row.util';
import type { KpiDueCounts } from './kpi-due.calculator';
import { countOf, hasTasksOverdueColumn } from './kpi-report-extras.loader';
import type { KpiReportPartials } from './kpi-report-partials';

/** Число «Просрочено (задачи)» по сотрудникам (userId → задач). */
type OverdueCounts = ReadonlyMap<string, number>;

/** Карта «Просрочено (задачи)», пока число не посчитано (0-заглушка). */
const NO_OVERDUE: OverdueCounts = new Map();

/** Числа колонок, которых в строках хранилища нет. */
export interface StoredReportLiveCounts {
    overdue: OverdueCounts;
    /** «К исполнению» из Битрикса; null — оно из строк хранилища. */
    due: KpiDueCounts | null;
}

/** Строки отчёта из хранилища: числа строк хранилища и живые колонки. */
export function storedReportRows(
    departament: readonly BXUserDto[],
    plan: ReportColumnsPlan,
    facts: StoredReportFacts,
    { overdue, due }: StoredReportLiveCounts,
): ReportData[] {
    const countsOf = storedReportCounts(plan, facts);
    return departament.map(user => {
        const stored = countsOf(user.ID);
        return buildReportRow(user, plan.columns, {
            ...stored,
            dueCount: innerCode =>
                due
                    ? countOf(due, user.ID, innerCode)
                    : stored.dueCount(innerCode),
            tasksOverdueCount: () => overdue.get(String(user.ID)) ?? 0,
        });
    });
}

/** Колонки «К исполнению», которых строки хранилища не дают (нет истории). */
function duePending(
    plan: ReportColumnsPlan,
    facts: StoredReportFacts,
): KpiReportPendingColumn[] {
    if (facts.planned !== null) return [];
    const codes = new Set<string>(plan.columns.map(column => column.innerCode));
    return REPORT_DUE_INNER_CODES.filter(code => codes.has(code));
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
 *    тоже;
 *  - «К исполнению» из Битрикса (`facts.planned === null`, 25.12): его
 *    колонки в `pending` всех промежуточных. Оно читается после задач:
 *    задачи дочитаны позже первых цифр — ещё один ответ, уже с ними
 *    (`beforeDue`).
 * Ячейки колонки из `pending` в строках — 0-заглушка: число не показывают.
 * Решение «из базы задач» — счёта хранилища задач, здесь не повторяется.
 * Выключены (клиент без `progressive`) — ничего. Не Injectable: живёт один
 * расчёт.
 */
export class KpiReportStorePartials {
    private readonly hasOverdue: boolean;
    private overdueRead = false;
    /** Последний промежуточный ушёл без «Просрочено (задачи)». */
    private overdueOwed = false;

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
        await this.publish(
            facts,
            await this.knownOverdue(),
            asOf.toISOString(),
        );
    }

    /** Строки свежие, а колонки ещё из Битрикса — первые цифры без них. */
    async beforeFinal(facts: StoredReportFacts): Promise<void> {
        if (!this.enabled) return;
        const overdue = await this.knownOverdue();
        if (overdue && facts.planned !== null) return;
        await this.publish(facts, overdue, null);
    }

    /** Задачи дочитаны, «К исполнению» ещё нет — цифры уже с задачами. */
    async beforeDue(facts: StoredReportFacts): Promise<void> {
        if (!this.enabled || !this.overdueOwed) return;
        await this.publish(facts, await this.overdue, null);
    }

    /** «Просрочено (задачи)», если его не ждать; придёт из Битрикса — null. */
    private async knownOverdue(): Promise<OverdueCounts | null> {
        return (await this.overduePending())
            ? null
            : this.overdue.catch(() => null);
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
        this.overdueOwed = overdue === null;
        await partials?.publish({
            report: storedReportRows(departament, plan, facts, {
                overdue: overdue ?? NO_OVERDUE,
                due: null,
            }),
            dataAsOf,
            pending: [
                ...duePending(plan, facts),
                ...(overdue ? [] : [REPORT_TASKS_OVERDUE_COLUMN.innerCode]),
            ],
        });
    }
}
