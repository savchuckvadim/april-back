import { Injectable } from '@nestjs/common';
import { runAsInteractive } from '@lib/core/call-context';
import { KPI_TASK_STORE_JOB_KIND } from '@lib/kpi-task-store';
import {
    KPI_TASK_STORE_ENTRY_CALL_SOURCE,
    KPI_TASK_STORE_ENTRY_DELTA_MAX_PAGES,
    KPI_TASK_STORE_ENTRY_LOCK_POLL_MS,
    KPI_TASK_STORE_ENTRY_LOCK_WAIT_MS,
    KPI_TASK_STORE_ENTRY_WAIT_MS,
} from '../constants/task-store.const';
import { KPI_TASK_STORE_PASS_OUTCOME } from '../lib/task-store-pass.types';
import { KpiTaskStorePassService } from './task-store-pass.service';

/** Итог короткой дочитки на входе для потребителя (отчёт, дайджест, лист). */
export interface KpiTaskStoreEntryDelta {
    /** Дочитка удалась — база свежая на `deltaAt`. */
    ok: boolean;
    /**
     * delta_at строки состояния после попытки: удалась — новая отметка, не
     * удалась — прежняя, если известна (не дождались — null: потребитель
     * берёт её из своей строки состояния).
     */
    deltaAt: Date | null;
    /** Почему не удалась (замок занят, нет полной загрузки, ошибка, не уложилась); удалась — null. */
    reason: string | null;
}

const timeoutResult = (waitMs: number): KpiTaskStoreEntryDelta => ({
    ok: false,
    deltaAt: null,
    reason: `дочитка задач не уложилась в ${Math.round(waitMs / 1000)} с — досчитает сама`,
});

/**
 * Короткая дочитка на входе (часть C: отчёт «Просрочено (задачи)»,
 * дайджест, лист Google, «Пересчитать»): человек ждёт — ИНТЕРАКТИВНЫЙ класс
 * вызовов, БЕЗ фоновой полосы, но под замком хранилища задач (идёт соседняя
 * дочитка — ждём её, идёт перечитка — сразу «не удалось»). Одна на процесс
 * и портал: отчёт, дайджест и лист, пришедшие разом, делят один полёт.
 * Вызывающий ждёт не дольше 15 с; полёт, не уложившийся в срок, доходит
 * сам (замок снимется в конце), но не дальше своего малого предела страниц
 * (20): изменений больше — «не удалась», дочитает фон, а полёт не читает
 * портал минутами рядом с прежним путём потребителя. Решение «можно ли
 * брать базу» — у потребителя. @Injectable без bitrix-состояния.
 */
@Injectable()
export class KpiTaskStoreEntryDeltaService {
    private readonly flights = new Map<
        string,
        Promise<KpiTaskStoreEntryDelta>
    >();

    constructor(private readonly passes: KpiTaskStorePassService) {}

    async refresh(
        domain: string,
        waitMs: number = KPI_TASK_STORE_ENTRY_WAIT_MS,
    ): Promise<KpiTaskStoreEntryDelta> {
        const flight = this.flights.get(domain) ?? this.start(domain);
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<KpiTaskStoreEntryDelta>(resolve => {
            timer = setTimeout(() => resolve(timeoutResult(waitMs)), waitMs);
            timer.unref?.();
        });
        try {
            return await Promise.race([flight, timeout]);
        } finally {
            if (timer) clearTimeout(timer);
        }
    }

    /** Есть ли идущий полёт по порталу (для тестов и журнала). */
    isRunning(domain: string): boolean {
        return this.flights.has(domain);
    }

    private start(domain: string): Promise<KpiTaskStoreEntryDelta> {
        const flight = runAsInteractive(KPI_TASK_STORE_ENTRY_CALL_SOURCE, () =>
            this.passes.run(domain, KPI_TASK_STORE_JOB_KIND.delta, {
                waitForLimit: false,
                entryPageCap: KPI_TASK_STORE_ENTRY_DELTA_MAX_PAGES,
                lockWait: {
                    waitMs: KPI_TASK_STORE_ENTRY_LOCK_WAIT_MS,
                    pollMs: KPI_TASK_STORE_ENTRY_LOCK_POLL_MS,
                    whileHeldBy: [KPI_TASK_STORE_JOB_KIND.delta],
                },
            }),
        )
            .then(
                (result): KpiTaskStoreEntryDelta => ({
                    ok: result.outcome === KPI_TASK_STORE_PASS_OUTCOME.done,
                    deltaAt: result.deltaAt,
                    reason: result.reason,
                }),
                (error: Error): KpiTaskStoreEntryDelta => ({
                    ok: false,
                    deltaAt: null,
                    reason: error.message,
                }),
            )
            .finally(() => {
                if (this.flights.get(domain) === flight) {
                    this.flights.delete(domain);
                }
            });
        this.flights.set(domain, flight);
        return flight;
    }
}
