import { ConfigService } from '@nestjs/config';
import { findMissingDependenciesDeep } from '@lib/core/testing/module-di-deep';
import { AdminPortalModule } from '../portal.module';

describe('DI-граф порталов админки', () => {
    it('сервис порталов получает хранилище и общую регистрацию портала', () => {
        expect(
            findMissingDependenciesDeep(AdminPortalModule, [ConfigService]),
        ).toEqual([]);
    });
});
