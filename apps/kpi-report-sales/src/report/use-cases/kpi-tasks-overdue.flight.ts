import type { KpiTasksOverdueCounts } from './kpi-report-extras.loader';

/** Чтение «Просрочено (задачи)» расчёта. */
export type KpiTasksOverdueRead = () => Promise<KpiTasksOverdueCounts>;

/**
 * «Просрочено (задачи)» одного расчёта отчёта — одно чтение на расчёт
 * (16.12). Путь хранилища запускает его сразу, параллельно с воротами и
 * строками; хранилищу нельзя верить — путь Битрикса берёт то же идущее
 * чтение, а не читает задачи второй раз. Упавшее чтение забывается раньше,
 * чем сбой увидит ждущий: путь Битрикса после сбоя пути хранилища читает
 * задачи заново — как до 16.12. Не @Injectable: живёт в одном вызове
 * `generateKpiReport`, без Битрикса в состоянии.
 */
export class KpiTasksOverdueFlight {
    private pending: Promise<KpiTasksOverdueCounts> | null = null;

    constructor(private readonly read: KpiTasksOverdueRead) {}

    get(): Promise<KpiTasksOverdueCounts> {
        if (this.pending) return this.pending;
        const pending = this.read();
        this.pending = pending;
        void pending.catch(() => {
            if (this.pending === pending) this.pending = null;
        });
        return pending;
    }
}
