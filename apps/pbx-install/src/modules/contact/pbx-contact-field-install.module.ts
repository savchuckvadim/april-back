import { PBXModule } from '@/modules/pbx';
import { PortalStoreModule } from '@lib/portal-lib/store/portal-store.module';
import { Module } from '@nestjs/common';
import { PortalContactModule } from '@lib/portal-lib/pbx-domain';
import { InstallEntityModule } from '../shared/entity/install-entity.module';
import { PbxContactInstallFieldUseCase } from './use-cases/pbx-contact-install-field.use-case';

/**
 * Установка UF-полей контакта на портал (Битрикс + зеркало в bitrixfields и
 * сброс слепка портала) — БЕЗ контроллеров. Импортируют pbx-install
 * (PbxContactInstallModule) и админка (страница «Импорт данных» ставит
 * наше поле одной колонки), не затягивая роуты установки в чужой Swagger
 * (ai/rules/app-api-surface.md).
 */
@Module({
    imports: [
        PBXModule,
        PortalStoreModule,
        PortalContactModule,
        InstallEntityModule,
    ],
    providers: [PbxContactInstallFieldUseCase],
    exports: [PbxContactInstallFieldUseCase],
})
export class PbxContactFieldInstallModule {}
