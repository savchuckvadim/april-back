import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AppCacheService } from '@lib/app-cache';
import { PortalSessionGuard } from '@lib/auth';
import { DigestModule } from '../digest.module';
import { KpiDigestTasksController } from '../controllers/digest-tasks.controller';

/**
 * Связи модуля дайджеста по метаданным (без подъёма приложения): каждая
 * классовая зависимость провайдеров и контроллеров объявлена в модуле,
 * экспортирована его импортом или глобальна. Сборка такое не ловит —
 * приложение падало бы на старте (ai/rules/app-api-surface.md).
 */

type Ctor = abstract new (...args: never[]) => unknown;

const PRIMITIVES: unknown[] = [
    Object,
    String,
    Number,
    Boolean,
    Array,
    Function,
];

const classesOf = (target: object, key: string): Ctor[] =>
    ((Reflect.getMetadata(key, target) as unknown[] | undefined) ?? []).filter(
        (item): item is Ctor => typeof item === 'function',
    );

const dependenciesOf = (unit: Ctor): Ctor[] =>
    classesOf(unit, 'design:paramtypes').filter(
        param => !PRIMITIVES.includes(param),
    );

/** Глобальные модули корня приложения: AppCacheModule. */
const GLOBALS: Ctor[] = [AppCacheService];

describe('DigestModule: связи провайдеров и контроллеров', () => {
    const imports = classesOf(DigestModule, 'imports');
    const available = new Set<Ctor>([
        ...GLOBALS,
        ...classesOf(DigestModule, 'providers'),
        ...imports.flatMap(module => classesOf(module, 'exports')),
    ]);

    it('каждая зависимость объявлена, экспортирована импортом или глобальна', () => {
        const units = [
            ...classesOf(DigestModule, 'providers'),
            ...classesOf(DigestModule, 'controllers'),
        ];
        const missing = units.flatMap(unit =>
            dependenciesOf(unit)
                .filter(dependency => !available.has(dependency))
                .map(dependency => `${unit.name} → ${dependency.name}`),
        );

        expect(missing).toEqual([]);
    });

    it('ручка списка задач — под guard’ом сессии портала из импортированного модуля', () => {
        const handler: unknown = Object.getOwnPropertyDescriptor(
            KpiDigestTasksController.prototype,
            'tasks',
        )?.value;
        const guards = classesOf(handler as object, GUARDS_METADATA);

        expect(guards).toContain(PortalSessionGuard);
        expect(available.has(PortalSessionGuard)).toBe(true);
    });
});
