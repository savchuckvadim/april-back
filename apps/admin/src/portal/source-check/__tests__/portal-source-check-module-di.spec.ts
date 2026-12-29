import { ConfigService } from '@nestjs/config';
import { findMissingDependenciesDeep } from '@lib/core/testing/module-di-deep';
import { AdminAddModule } from '../../../admin-app.module';
import { PortalSourceCheckModule } from '../portal-source-check.module';

describe('DI-граф сверки карт портала', () => {
    it('у сверки есть все зависимости', () => {
        expect(
            findMissingDependenciesDeep(PortalSourceCheckModule, [
                ConfigService,
            ]),
        ).toEqual([]);
    });

    it('сверка подключена в админку', () => {
        const imports = Reflect.getMetadata(
            'imports',
            AdminAddModule,
        ) as unknown[];

        expect(imports).toContain(PortalSourceCheckModule);
    });
});
