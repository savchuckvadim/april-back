import { ConfigService } from '@nestjs/config';
import { findMissingDependenciesDeep } from '@lib/core/testing/module-di-deep';
import { PrismaService } from 'src/core/prisma';
import { PbxCompanyInstallModule } from '@app/pbx-install/company/pbx-company-install.module';
import { DataImportAdminModule } from '../data-import-admin.module';

describe('DI-граф страницы «Импорт данных» в админке', () => {
    it('контроллер, отчёт, сопоставление и установщик полей компании получают зависимости', () => {
        // ConfigModule и PrismaModule в приложении глобальные.
        expect(
            findMissingDependenciesDeep(DataImportAdminModule, [
                ConfigService,
                PrismaService,
            ]),
        ).toEqual([]);
    });

    it('pbx-install после выноса установщика в свой модуль собирается', () => {
        expect(
            findMissingDependenciesDeep(PbxCompanyInstallModule, [
                ConfigService,
                PrismaService,
            ]),
        ).toEqual([]);
    });
});
