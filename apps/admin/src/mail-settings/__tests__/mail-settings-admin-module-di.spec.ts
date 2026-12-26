import { ConfigService } from '@nestjs/config';
import { findMissingDependenciesDeep } from '@lib/core/testing/module-di-deep';
import { PrismaService } from 'src/core/prisma';
import { MailSettingsAdminModule } from '../mail-settings-admin.module';

describe('DI-граф настроек почты в админке', () => {
    it('контроллер и сервисы получают зависимости', () => {
        // ConfigModule и PrismaModule в приложении глобальные.
        expect(
            findMissingDependenciesDeep(MailSettingsAdminModule, [
                ConfigService,
                PrismaService,
            ]),
        ).toEqual([]);
    });
});
