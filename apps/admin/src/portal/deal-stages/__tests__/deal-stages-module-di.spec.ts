import 'reflect-metadata';
import { AdminDealStagesModule } from '../deal-stages.module';

/**
 * Статическая проверка DI-графа источника стадий: каждая зависимость
 * конструктора провайдера И КОНТРОЛЛЕРА обязана быть доступна в модуле
 * или в экспортах его импортов.
 *
 * ЗАЧЕМ: юнит-тесты сервиса работают на моках, поэтому забытый импорт
 * (здесь — PBXModule или PrismaModule) виден только при старте приложения:
 * `imports: [XxxModule]` даёт модулю лишь то, что тот ЭКСПОРТИРУЕТ, и
 * контроллер падает UnknownDependenciesException уже в рантайме
 * (ai/rules/app-api-surface.md). Проверка повторяет ту, что стоит у
 * каталога анкет — соседнего модуля с тем же устройством.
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
            if (!available.has(dependency)) {
                missing.push(`${consumer.name} → ${dependency.name}`);
            }
        }
    }
    return missing;
};

describe('DI-граф источника стадий воронки (admin)', () => {
    it('сервис и контроллер получают Битрикс и Prisma', () => {
        expect(missingIn(AdminDealStagesModule)).toEqual([]);
    });
});
