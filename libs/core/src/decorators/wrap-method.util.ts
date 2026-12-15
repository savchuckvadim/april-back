import 'reflect-metadata';

export type DecoratedMethod = (this: unknown, ...args: unknown[]) => unknown;

/**
 * Обернуть метод в декораторе, не спрятав его от Nest.
 *
 * Метаданные других декораторов метода (`@Cron`, `@Process`, `@OnQueueFailed` …)
 * живут на САМОЙ функции. Обёртка — новая функция, поэтому без переноса Nest
 * schedule и Bull перестали бы её находить, и крон или обработчик очереди молча
 * не запустился бы. Имя и число параметров тоже переносятся: Bull по числу
 * параметров обработчика выбирает стиль (больше одного — колбэк `(job, done)`).
 */
export const wrapMethod = (
    descriptor: PropertyDescriptor,
    wrap: (method: DecoratedMethod) => DecoratedMethod,
): void => {
    const original: unknown = descriptor.value;
    if (typeof original !== 'function') return;
    const method = original as DecoratedMethod;
    const wrapped = wrap(method);
    for (const key of Reflect.getOwnMetadataKeys(method)) {
        Reflect.defineMetadata(
            key,
            Reflect.getOwnMetadata(key, method),
            wrapped,
        );
    }
    Object.defineProperty(wrapped, 'name', { value: method.name });
    Object.defineProperty(wrapped, 'length', { value: method.length });
    descriptor.value = wrapped;
};
