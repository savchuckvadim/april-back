import 'reflect-metadata';
import { annotateCallContext, CallSource } from '@lib/core/call-context';
import { wrapMethod } from '@lib/core/decorators/wrap-method.util';
import type { KpiWork } from '../constants/kpi-work.const';

/** Метка подписанной точки входа: по ней тест-страж находит неподписанные. */
export const KPI_CALL_SOURCE_METADATA = 'kpi-report-sales:call-source';

/**
 * Портал задачи очереди — `job.data.domain`; у крона аргумента нет, и у
 * задачи без портала (публичная ссылка — только токен) тоже — undefined.
 */
export const jobDomainOf = (arg: unknown): string | undefined => {
    if (typeof arg !== 'object' || arg === null) return undefined;
    const data = (arg as { data?: unknown }).data;
    if (typeof data !== 'object' || data === null) return undefined;
    const domain = (data as { domain?: unknown }).domain;
    return typeof domain === 'string' && domain.trim()
        ? domain.trim()
        : undefined;
};

/**
 * Подпись точки входа фоновой работы kpi-report-sales — крона или
 * обработчика очереди (задача 9, пункт 3): `@CallSource` с источником и
 * описанием из `KPI_WORK`, а у задачи очереди ещё портал
 * (`annotateCallContext({ domain })` из `job.data.domain`).
 *
 * ```ts
 * @Process(JobNames.SALES_AI_ANALYTICS_PUSH)
 * @KpiCallSource(KPI_WORK.aiPush)
 * async handlePush(job: Job<AiPushJobData>) {}
 * ```
 *
 * Класс работы — фон, как и без подписи: поведение (доля ограничителя,
 * таймауты, паузы) не меняется, меняется только подпись в журнале.
 */
export const KpiCallSource =
    (work: KpiWork): MethodDecorator =>
    (target, propertyKey, descriptor) => {
        // Внутренняя обёртка выполняется уже в контексте CallSource.
        wrapMethod(
            descriptor,
            method =>
                function (this: unknown, ...args: unknown[]): unknown {
                    annotateCallContext(() => ({
                        domain: jobDomainOf(args[0]),
                    }));
                    return method.apply(this, args);
                },
        );
        CallSource(work.source, work.operation)(
            target,
            propertyKey,
            descriptor,
        );
        if (typeof descriptor.value === 'function') {
            Reflect.defineMetadata(
                KPI_CALL_SOURCE_METADATA,
                work,
                descriptor.value,
            );
        }
    };
