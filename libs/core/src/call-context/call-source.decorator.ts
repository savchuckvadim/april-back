import { wrapMethod } from '../decorators/wrap-method.util';
import { runAsCallSource } from './call-context';

/**
 * Пометка точки входа фоновой работы: крона или обработчика очереди.
 *
 * ```ts
 * @Cron(RESCUE_CRON, { name: 'xo-dispatch-rescue' })
 * @CallSource('cron:xo-dispatch-rescue', 'Крон: подстраховка ХО')
 * async tick(): Promise<void> {}
 * ```
 *
 * Каждый вызов метода идёт в своём фоновом контексте (`runAsCallSource`):
 * тревоги и журнал сбоев Битрикса знают, какой крон или очередь
 * обращались, а `annotateCallContext` внутри дописывает портал, карточку и
 * сотрудника. Порядок с `@Cron`/`@Process` не важен — метаданные
 * переносятся на обёртку (wrapMethod); но ставить ниже них привычнее и нагляднее.
 */
export const CallSource =
    (source: string, operation?: string): MethodDecorator =>
    (_target, _propertyKey, descriptor) =>
        wrapMethod(
            descriptor,
            method =>
                function (this: unknown, ...args: unknown[]) {
                    return runAsCallSource(source, operation, (): unknown =>
                        method.apply(this, args),
                    );
                },
        );
