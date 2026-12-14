import { Logger } from '@nestjs/common';
import { wrapMethod } from '../decorators/wrap-method.util';
import {
    CRON_RUN_CLAIM,
    claimCronRun,
    isCronOncePerClusterEnabled,
} from './cron-run-claim';

const logger = new Logger('CronOncePerCluster');

/**
 * Крон выполняется один раз на всю систему, а не на каждом узле (cron-run-claim.ts).
 *
 * ```ts
 * @Cron(RESCUE_CRON, { name: 'xo-dispatch-rescue' })
 * @CronOncePerCluster('xo-dispatch-rescue')
 * async tick(): Promise<void> {}
 * ```
 *
 * Флаг CRON_ONCE_PER_CLUSTER не 'true' — метод вызывается как раньше.
 * Ставить только на точку входа по расписанию: ручной запуск того же метода в ту же
 * минуту был бы пропущен — для него нужен отдельный метод.
 * Крон, которому положено работать на каждом узле (локальные файлы, память процесса),
 * помечается комментарием `// cron-per-node: <причина>` над @Cron — этого требует
 * __tests__/cron-once-coverage.spec.ts.
 */
export const CronOncePerCluster =
    (name: string): MethodDecorator =>
    (_target, _propertyKey, descriptor) =>
        wrapMethod(
            descriptor,
            method =>
                async function (this: unknown, ...args: unknown[]) {
                    if (!isCronOncePerClusterEnabled()) {
                        return method.apply(this, args) as unknown;
                    }
                    const claim = await claimCronRun(name);
                    if (claim === CRON_RUN_CLAIM.CLAIMED) {
                        return method.apply(this, args) as unknown;
                    }
                    if (claim === CRON_RUN_CLAIM.TAKEN) {
                        logger.debug(
                            `Крон ${name}: этот запуск выполняет другой узел`,
                        );
                        return undefined;
                    }
                    // Лучше пропустить тик, чем выполнить крон на всех узлах сразу
                    logger.error(
                        `Крон ${name} пропущен: Redis недоступен — не понять, выполнил ли запуск другой узел`,
                        { telegram: true },
                    );
                    return undefined;
                },
        );
