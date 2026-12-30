import 'reflect-metadata';
import { ColdHookTmcModule } from '../cold-hook-tmc.module';

/**
 * Статическая проверка DI-графа модуля обзвона ТМЦ: каждая зависимость
 * конструктора провайдера И КОНТРОЛЛЕРА обязана быть доступна в модуле или
 * в экспортах его импортов.
 *
 * ЗАЧЕМ: юнит-тесты работают на моках, поэтому забытый импорт виден только
 * при старте приложения. 21.12.2026 прод event-sales не поднялся ровно так
 * — замку прозвона нужен был Redis, а модуль его не импортировал. Помощник
 * — копия из cold-hook-v2-module-di.spec.ts (у DI-спеков event-sales общего
 * помощника нет).
 */

type Ctor = new (...args: never[]) => unknown;

const metadataOf = (module: Ctor, key: string): unknown[] =>
    (Reflect.getMetadata(key, module) as unknown[] | undefined) ?? [];

function consumersOf(module: Ctor): Ctor[] {
    return [
        ...metadataOf(module, 'providers'),
        ...metadataOf(module, 'controllers'),
    ].filter((item): item is Ctor => typeof item === 'function');
}

function exportsOf(module: Ctor, seen = new Set<Ctor>()): Set<Ctor> {
    const result = new Set<Ctor>();
    if (seen.has(module)) return result;
    seen.add(module);
    for (const item of metadataOf(module, 'exports')) {
        if (typeof item !== 'function') continue;
        const exported = item as Ctor;
        const isModule = [
            'imports',
            'providers',
            'exports',
            'controllers',
        ].some(key => Reflect.getMetadata(key, exported) !== undefined);
        if (isModule) {
            for (const nested of exportsOf(exported, seen)) result.add(nested);
            continue;
        }
        result.add(exported);
    }
    return result;
}

/**
 * Что доступно модулю: свои провайдеры + экспорты импортов. Глобальные
 * модули (`@Global`, как Prisma и Telegram) в метадате импортов не видны —
 * их зависимости проверке не подлежат, поэтому исключаем по имени.
 *
 * RedisService здесь НЕТ, и добавлять его нельзя: `RedisModule`
 * (libs/core/src/redis/redis.module.ts) НЕ помечен `@Global`, его надо
 * импортировать явно. 21.12.2026 он стоял в этом списке — тест прошёл,
 * а event-sales не поднялся на проде: «Nest can't resolve dependencies
 * of the PozvonRunLock (RedisService)». Исключение по имени прячет ровно
 * тот класс ошибок, ради которого написан этот тест.
 */
const GLOBAL_PROVIDER_NAMES = new Set([
    'PrismaService',
    'ConfigService',
    'TelegramService',
    'MetricsService',
    'EventEmitter2',
    // AppCacheModule помечен @Global: сервис доступен без импорта модуля.
    'AppCacheService',
]);

function availableIn(module: Ctor): Set<Ctor> {
    const available = new Set<Ctor>(
        metadataOf(module, 'providers').filter(
            (item): item is Ctor => typeof item === 'function',
        ),
    );
    for (const item of metadataOf(module, 'imports')) {
        if (typeof item !== 'function') continue;
        for (const exported of exportsOf(item as Ctor)) available.add(exported);
    }
    return available;
}

function dependenciesOf(consumer: Ctor): Ctor[] {
    const params =
        (Reflect.getMetadata('design:paramtypes', consumer) as
            | unknown[]
            | undefined) ?? [];
    return params.filter(
        (param): param is Ctor =>
            typeof param === 'function' &&
            ![Object, String, Number, Boolean, Array, Function].includes(
                param as never,
            ),
    );
}

const missingIn = (module: Ctor): string[] => {
    const available = availableIn(module);
    const missing: string[] = [];
    for (const consumer of consumersOf(module)) {
        for (const dependency of dependenciesOf(consumer)) {
            if (GLOBAL_PROVIDER_NAMES.has(dependency.name)) continue;
            if (!available.has(dependency)) {
                missing.push(`${consumer.name} → ${dependency.name}`);
            }
        }
    }
    return missing;
};

describe('DI-граф обзвона ТМЦ (event-sales)', () => {
    it('контроллеры, очереди, крон и сервисы получают свои зависимости', () => {
        expect(missingIn(ColdHookTmcModule)).toEqual([]);
    });
});
