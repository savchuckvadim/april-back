import { Module } from '@nestjs/common';
import { PBXModule } from '@/modules/pbx';
import { PortalStoreModule } from '@lib/portal-lib/store/portal-store.module';
import { PortalCompanyModule } from '@lib/portal-lib/pbx-domain';
import { InstallEntityModule } from '../shared/entity/install-entity.module';
import { PbxCompanyInstallFieldUseCase } from './use-cases/pbx-company-install-field.use-case';

/**
 * Установка UF-полей компании на портал (Битрикс + зеркало в bitrixfields и
 * сброс слепка портала) — БЕЗ контроллеров. Импортируют pbx-install
 * (PbxCompanyInstallModule) и админка (страница «Импорт данных» ставит
 * наше поле одной колонки), не затягивая роуты установки в чужой Swagger
 * (ai/rules/app-api-surface.md).
 */
@Module({
    imports: [
        PBXModule,
        PortalStoreModule,
        PortalCompanyModule,
        InstallEntityModule,
    ],
    providers: [PbxCompanyInstallFieldUseCase],
    exports: [PbxCompanyInstallFieldUseCase],
})
export class PbxCompanyFieldInstallModule {}
