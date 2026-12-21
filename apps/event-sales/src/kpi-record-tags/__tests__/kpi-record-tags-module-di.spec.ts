import 'reflect-metadata';
import { AppCacheService } from '@lib/app-cache';
import { KpiRecordTagsModule } from '../kpi-record-tags.module';
import { SideFlowModule } from '../../shared/side-flow/side-flow.module';

/**
 * Статическая проверка DI-графа «Изменить признаки» и side-flow (замок
 * строки): каждая зависимость конструктора провайдера и контроллера должна
 * быть в модуле или в экспортах его импортов — забытый импорт иначе виден
 * только при старте приложения. AppCacheService — @Global корня event-sales.
 */
type Ctor = new (...args: never[]) => unknown;

const GLOBALS: Ctor[] = [AppCacheService];

const metadataOf = (key: string, target: Ctor): unknown[] =>
    (Reflect.getMetadata(key, target) as unknown[] | undefined) ?? [];

const classesOf = (items: unknown[]): Ctor[] =>
    items.filter((item): item is Ctor => typeof item === 'function');

const isModule = (target: Ctor): boolean =>
    ['imports', 'providers', 'exports', 'controllers'].some(
        key => Reflect.getMetadata(key, target) !== undefined,
    );

function exportsOf(module: Ctor, seen = new Set<Ctor>()): Set<Ctor> {
    const result = new Set<Ctor>();
    if (seen.has(module)) return result;
    seen.add(module);
    for (const item of classesOf(metadataOf('exports', module))) {
        if (isModule(item)) {
            for (const nested of exportsOf(item, seen)) result.add(nested);
        } else {
            result.add(item);
        }
    }
    return result;
}

function missingIn(module: Ctor): string[] {
    const available = new Set<Ctor>([
        ...GLOBALS,
        ...classesOf(metadataOf('providers', module)),
    ]);
    for (const imported of classesOf(metadataOf('imports', module))) {
        for (const exported of exportsOf(imported)) available.add(exported);
    }
    const consumers = [
        ...classesOf(metadataOf('providers', module)),
        ...classesOf(metadataOf('controllers', module)),
    ];
    const missing: string[] = [];
    for (const consumer of consumers) {
        const params = classesOf(metadataOf('design:paramtypes', consumer));
        for (const dependency of params) {
            if (
                [Object, String, Number, Boolean, Array].includes(
                    dependency as never,
                )
            ) {
                continue;
            }
            if (!available.has(dependency)) {
                missing.push(`${consumer.name} → ${dependency.name}`);
            }
        }
    }
    return missing;
}

describe('DI-граф «Изменить признаки»', () => {
    it('KpiRecordTagsModule: все зависимости провайдеров и контроллера доступны', () => {
        expect(missingIn(KpiRecordTagsModule)).toEqual([]);
    });

    it('SideFlowModule: замок строки получает Redis', () => {
        expect(missingIn(SideFlowModule)).toEqual([]);
    });
});
