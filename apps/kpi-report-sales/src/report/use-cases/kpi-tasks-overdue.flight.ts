import { isAwaitedByPerson, runAsInteractive } from '@lib/core/call-context';
import {
    KPI_REPORT_BITRIX_TIMEOUT_MS,
    KPI_REPORT_TASKS_CALL_SOURCE,
} from '../constants/report-queue.const';
import type { KpiTasksOverdueCounts } from './kpi-report-extras.loader';

/** Чтение «Просрочено (задачи)» расчёта. */
export type KpiTasksOverdueRead = () => Promise<KpiTasksOverdueCounts>;

/** Как читать задачи: параллельно с путём хранилища или на пути Битрикса. */
export interface KpiTasksOverdueReads {
    /** Путь хранилища: параллельно с воротами — своим экземпляром Битрикса. */
    parallel: KpiTasksOverdueRead;
    /** Путь Битрикса: как на проде — основной экземпляр, после батча. */
    inline: KpiTasksOverdueRead;
}

/**
 * «Просрочено (задачи)» одного расчёта отчёта (16.12). Путь хранилища
 * запускает чтение сразу (`start`), параллельно с воротами и строками, —
 * интерактивом со своим таймаутом обращения: на пути хранилища человек
 * ждёт только задачи. Остальная работа отчёта и дочитка — фон с паузами
 * (лимит времени методов Битрикса — 480 с за 10 минут). Путь Битрикса
 * (`get`) берёт уже идущее чтение, а не читает задачи второй раз; не было
 * — читает как на проде. Упавшее чтение забывается раньше, чем сбой
 * увидит ждущий: путь Битрикса после сбоя пути хранилища читает заново.
 *
 * Интерактивом — только когда отчёт ждёт человек (HTTP или очередь его
 * отчёта, `isAwaitedByPerson`). Отчёт, которого никто не ждёт (снимок
 * публичной ссылки), читает задачи в своём фоновом контексте: подпись
 * работы в журнале остаётся его, а место фона портала задачи не обходят и
 * остальной фон портала не держат.
 * Не @Injectable: живёт в одном вызове `generateKpiReport`.
 */
export class KpiTasksOverdueFlight {
    private pending: Promise<KpiTasksOverdueCounts> | null = null;

    constructor(private readonly reads: KpiTasksOverdueReads) {}

    /** Путь хранилища: запустить чтение параллельно (или взять идущее). */
    start(): Promise<KpiTasksOverdueCounts> {
        if (this.pending) return this.pending;
        const pending = isAwaitedByPerson()
            ? runAsInteractive(
                  KPI_REPORT_TASKS_CALL_SOURCE,
                  this.reads.parallel,
                  { requestTimeoutMs: KPI_REPORT_BITRIX_TIMEOUT_MS },
              )
            : this.reads.parallel();
        this.pending = pending;
        void pending.catch(() => {
            if (this.pending === pending) this.pending = null;
        });
        return pending;
    }

    /**
     * Путь Битрикса: идущее чтение пути хранилища или своё, как на проде.
     * Идущее чтение может упасть уже после того, как путь Битрикса его взял,
     * — тогда задачи читаются заново на основном экземпляре (как на проде),
     * а не роняют весь расчёт.
     */
    get(): Promise<KpiTasksOverdueCounts> {
        const pending = this.pending;
        return pending
            ? pending.catch(() => this.reads.inline())
            : this.reads.inline();
    }
}
