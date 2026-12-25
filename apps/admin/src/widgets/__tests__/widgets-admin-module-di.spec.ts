import { ConfigService } from '@nestjs/config';
import { findMissingDependenciesDeep } from '@lib/core/testing/module-di-deep';
import { PrismaService } from 'src/core/prisma';
import { WidgetsAdminModule } from '../widgets-admin.module';

describe('DI-граф виджетов приложения в админке', () => {
    it('контроллер и сервисы получают каталог виджетов и настройки вендора', () => {
        // ConfigModule и PrismaModule в приложении глобальные.
        expect(
            findMissingDependenciesDeep(WidgetsAdminModule, [
                ConfigService,
                PrismaService,
            ]),
        ).toEqual([]);
    });
});
