import { Logger } from '@nestjs/common';
import type { DayStoreGateWait } from '../../day-store/constants/day-store-gate.const';
import type {
    DayStoreEventsQuery,
    DayStoreReportQuery,
} from '../../day-store/report-source/day-store-report.source';
import {
    dueActionCodes,
    type StoredReportFacts,
} from '../../day-store/lib/stored-report.util';
import type { ReportData } from '../../shared/dto/kpi.dto';
import type { NormalizedReportPeriod } from '../../shared/lib/date-util';
import { KPI_SOURCE, kpiSourceOf, type KpiSource } from '../../shared/metrics';
import type { BXUserDto } from '../dto/kpi-report-request.dto';
import type { ReportColumnsPlan } from '../lib/report-columns-plan.util';
import type { KpiDueCounts } from './kpi-due.calculator';
import type { KpiReportPartials } from './kpi-report-partials';
import {
    KpiReportStorePartials,
    storedReportRows,
} from './kpi-report-store-partials';
import type { KpiTasksOverdueStorePort } from './kpi-tasks-overdue.reads';

/** Источник чисел из хранилища показателей по дням (DayStoreReportSource). */
export interface KpiReportStorePort {
    isOn(domain: string): Promise<boolean>;
    eventFacts(query: DayStoreEventsQuery): Promise<StoredReportFacts | null>;
    requestReread(
        query: Pick<DayStoreReportQuery, 'domain' | 'from' | 'to' | 'now'>,
        kind: 'events',
    ): Promise<void>;
}

/** Что считать: портал, сотрудники, период, колонки. */
export interface KpiReportFromStoreInput {
    domain: string;
    departament: readonly BXUserDto[];
    period: NormalizedReportPeriod;
    plan: ReportColumnsPlan;
    now: Date;
    /**
     * «Пересчитать»: свежие числа из Битрикса сразу (null), хранилище
     * перечитывается джобой своей очереди.
     */
    forceRefresh: boolean;
    /** Сколько ждать идущую дочитку; не задано — коротко (HTTP). */
    topUpWait?: DayStoreGateWait;
    /**
     * «Просрочено (задачи)» — хранилище задач или Битрикс (по режиму); идёт
     * параллельно с воротами и строками хранилища (`KpiTasksOverdueFlight`).
     */
    tasksOverdue: () => Promise<ReadonlyMap<string, number>>;
    /**
     * База задач для первых цифр: число до дочитки на входе и придёт ли
     * колонка без Битрикса (решение счёта хранилища задач).
     */
    tasksOverdueStore: KpiTasksOverdueStorePort;
    /**
     * «К исполнению» из Битрикса — тот же счёт, что на его пути. Зовётся,
     * только когда истории до периода в хранилище нет, и после задач:
     * параллельных обращений к порталу нет.
     */
    due: () => Promise<KpiDueCounts>;
    /**
     * Промежуточные ответы расчёта (контракт partial): предварительные
     * цифры — только через них, конвертом `partial`, никогда как итог.
     * Выключены (`enabled` false) у клиента без `progressive`.
     */
    partials?: KpiReportPartials;
}

/** Отчёт, посчитанный из хранилища. */
export interface KpiReportFromStoreResult {
    report: ReportData[];
    /** «К исполнению» пришло из Битрикса: истории до периода нет. */
    dueFromBitrix: boolean;
}

/** Источник этапа хранилища: отказало — Битрикс, часть колонок оттуда — оба. */
export const storePhaseSource = (
    stored: KpiReportFromStoreResult | null,
): KpiSource =>
    stored?.dueFromBitrix ? KPI_SOURCE.mixed : kpiSourceOf(stored !== null);

/**
 * KPI-отчёт из хранилища (режим `on`): та же строка `buildReportRow` по
 * тем же колонкам, числа — из строк хранилища (`storedReportCounts`),
 * «Просрочено (задачи)» — живьём, ПАРАЛЛЕЛЬНО с воротами и строками
 * (16.12: раунды задач на garantservisvoronezh ~20 с шли после ворот).
 * Хранилищу нельзя верить — null сразу, не дожидаясь задач: их идущее
 * чтение берёт путь Битрикса. Любой сбой пути хранилища (и чтения задач)
 * — null с причиной в журнал: отчёт считается из Битрикса, как раньше.
 * Период готов, а истории до него нет (`facts.planned === null`) — события
 * из хранилища, из Битрикса только «К исполнению», следом за задачами; его
 * сбой — как сбой задач: первые цифры остаются, итог — путём Битрикса.
 *
 * Отчёт по частям (`partials` включены, `KpiReportStorePartials`): дочитка
 * идёт дольше ~3 с — сначала строки на момент последней удачной дочитки
 * (1б); строки свежие, а задачи ещё дочитываются в базу — первые цифры с
 * прежним числом базы; задачи или «К исполнению» из Битрикса — без них.
 * Итог — после дочитки (строки заново из базы), задач и «К исполнению»;
 * промежуточные публикуются раньше, чем вернётся итог (вызывающий пишет его
 * поверх).
 * Досылка итога живёт в памяти процесса — при выкладке теряется (подпись
 * на экране остаётся, следующее открытие догонит). Не @Injectable.
 */
export class KpiReportFromStore {
    private readonly logger = new Logger(KpiReportFromStore.name);

    constructor(private readonly store: KpiReportStorePort) {}

    async build(
        input: KpiReportFromStoreInput,
    ): Promise<KpiReportFromStoreResult | null> {
        if (input.forceRefresh) {
            const { period } = input;
            await this.store.requestReread(
                {
                    domain: input.domain,
                    from: period.fromIso,
                    to: period.toIsoInclusive,
                    now: input.now,
                },
                'events',
            );
            return null;
        }
        try {
            return await this.compute(input);
        } catch (error) {
            this.logger.warn(
                `[${input.domain}] отчёт из хранилища не посчитан — из Битрикса: ${(error as Error).message}`,
            );
            return null;
        }
    }

    private async compute(
        input: KpiReportFromStoreInput,
    ): Promise<KpiReportFromStoreResult | null> {
        const { plan, period } = input;
        const overdueRead = input.tasksOverdue();
        // Сбой задач до конца ворот — не «необработанный»: его бросит await ниже.
        void overdueRead.catch(() => undefined);
        const partials = new KpiReportStorePartials(input, overdueRead);
        const facts = await this.store.eventFacts({
            domain: input.domain,
            from: period.fromIso,
            to: period.toIsoInclusive,
            userIds: input.departament.map(user => user.ID),
            dueActionCodes: plan.dueColumns.length
                ? dueActionCodes(plan)
                : null,
            now: input.now,
            topUpWait: input.topUpWait,
            ...(partials.enabled
                ? {
                      onProvisional: (stale: StoredReportFacts, asOf: Date) =>
                          partials.provisional(stale, asOf),
                  }
                : {}),
        });
        if (!facts) return null;
        await partials.beforeFinal(facts);
        // К порталу — по очереди: «К исполнению» только после задач.
        const overdue = await overdueRead;
        const dueFromBitrix = facts.planned === null;
        if (dueFromBitrix) await partials.beforeDue(facts);
        const due = dueFromBitrix ? await input.due() : null;
        return {
            report: storedReportRows(input.departament, plan, facts, {
                overdue,
                due,
            }),
            dueFromBitrix,
        };
    }
}
