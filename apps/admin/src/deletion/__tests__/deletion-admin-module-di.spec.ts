import { ConfigService } from '@nestjs/config';
import { PrismaService } from '@/core/prisma';
import { findMissingDependenciesDeep } from '@lib/core/testing/module-di-deep';
import { DeletionAdminModule } from '../deletion-admin.module';

describe('DI-граф удаления порталов и клиентов', () => {
    it('сервисы получают ключи портала, ключи приложения и кэш', () => {
        // ConfigModule и PrismaModule в приложении глобальные.
        expect(
            findMissingDependenciesDeep(DeletionAdminModule, [
                ConfigService,
                PrismaService,
            ]),
        ).toEqual([]);
    });
});
