import { ConfigService } from '@nestjs/config';
import { findMissingDependenciesDeep } from '@lib/core/testing/module-di-deep';
import { EventServiceModule } from '../event-service.module';

/**
 * event-service собирается целиком: дыра во вложенном модуле видна только
 * при старте, то есть уже на проде.
 */
describe('DI-граф приложения event-service', () => {
    it('все зависимости во всём дереве модулей доступны', () => {
        expect(
            findMissingDependenciesDeep(EventServiceModule, [ConfigService]),
        ).toEqual([]);
    });
});
