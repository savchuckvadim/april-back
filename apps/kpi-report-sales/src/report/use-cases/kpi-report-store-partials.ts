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
import type { KpiTasksOverdueStorePort } from './kpi-tasks-overdue.reads';

/** Число «Просрочено (задачи)» по сотрудникам (userId → задач). */
type OverdueCounts = ReadonlyMap<string, number>;

/** Карта «Просрочено (задачи)», пока число не посчитано (0-заглушка). */
const NO_OVERDUE: OverdueCounts = new Map();

/** «Просрочено (задачи)» первых цифр; `asOf` null — число свежее. */
interface KnownOverdue {
    counts: OverdueCounts;
    asOf: Date | null;
}

/** Более ранний из двух моментов; null — свежее, в счёт не идёт. */
const earliestOf = (a: Date | null, b: Date | null): Date | null => {
    if (!a || !b) return a ?? b;
    return a.getTime() <= b.getTime() ? a : b;
};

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
    /** «Просрочено (задачи)» из базы задач (`KpiTaskStoreRun`). */
    tasksOverdueStore: KpiTasksOverdueStorePort;
}

/**
 * Промежуточные ответы отчёта из хранилища (контракт partial, задача 7
 * плана первой загрузки):
 *  - 1б, `provisional`: идущая дочитка дольше ~3 с — строки на момент
 *    последней удачной дочитки, `dataAsOf` — её время;
 *  - П4, `beforeFinal`: строки свежие, а «Просрочено (задачи)» ещё
 *    читается из Битрикса (хранилище задач не `on`, база не готова) —
 *    первые цифры без неё: колонка в `pending` (на экране «…»), итог — с
 *    ней; уже прочитана (кэш закрытых месяцев) — промежуточного нет;
 *  - «Просрочено (задачи)» из базы задач (`on`), а база старше 2 минут и
 *    ждёт дочитку на входе (до 15 с после простоя) — первые цифры с
 *    прежним числом базы, `dataAsOf` — момент, на который оно верно, итог —
 *    со свежим (решение владельца 25.12: свежих задач не ждать). База
 *    свежая — число сразу, промежуточного ради него нет;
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
    /** Последний промежуточный ушёл без свежего «Просрочено (задачи)». */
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
            asOf,
        );
    }

    /** Строки свежие, а колонки ещё нет (или она прежняя) — первые цифры. */
    async beforeFinal(facts: StoredReportFacts): Promise<void> {
        if (!this.enabled) return;
        const overdue = await this.knownOverdue();
        if (overdue && !overdue.asOf && facts.planned !== null) return;
        await this.publish(facts, overdue, null);
    }

    /** Задачи дочитаны, «К исполнению» ещё нет — цифры уже с задачами. */
    async beforeDue(facts: StoredReportFacts): Promise<void> {
        if (!this.enabled || !this.overdueOwed) return;
        const counts = await this.overdue;
        await this.publish(facts, { counts, asOf: null }, null);
    }

    /**
     * «Просрочено (задачи)» для первых цифр: прочитано — свежее; база ждёт
     * дочитку — прежнее число с его моментом; база свежая — миллисекунды,
     * ждём; придёт из Битрикса — null.
     */
    private async knownOverdue(): Promise<KnownOverdue | null> {
        const { tasksOverdueStore } = this.input;
        const stored = this.isOverdueRead()
            ? null
            : await tasksOverdueStore.beforeRefresh();
        // Пока читали прежнее, могло прийти свежее — оно лучше.
        if (this.isOverdueRead()) return this.freshOverdue();
        if (stored) return stored;
        return (await tasksOverdueStore.fromStore())
            ? this.freshOverdue()
            : null;
    }

    private freshOverdue(): Promise<KnownOverdue | null> {
        return this.overdue.then(
            counts => ({ counts, asOf: null }),
            () => null,
        );
    }

    /** Колонка уже прочитана (или её в отчёте нет). */
    private isOverdueRead(): boolean {
        return !this.hasOverdue || this.overdueRead;
    }

    /** Промежуточный ответ: нет числа просрочек — колонка в `pending`. */
    private async publish(
        facts: StoredReportFacts,
        overdue: KnownOverdue | null,
        eventsAsOf: Date | null,
    ): Promise<void> {
        const { departament, plan, partials } = this.input;
        this.overdueOwed = !overdue || overdue.asOf !== null;
        const dataAsOf = earliestOf(eventsAsOf, overdue?.asOf ?? null);
        await partials?.publish({
            report: storedReportRows(departament, plan, facts, {
                overdue: overdue?.counts ?? NO_OVERDUE,
                due: null,
            }),
            dataAsOf: dataAsOf?.toISOString() ?? null,
            pending: [
                ...duePending(plan, facts),
                ...(overdue ? [] : [REPORT_TASKS_OVERDUE_COLUMN.innerCode]),
            ],
        });
    }
}
