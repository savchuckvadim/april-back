import { Module } from '@nestjs/common';
import { PortalSessionModule } from '@lib/auth';
import { DadataModule } from '@lib/dadata';
import { RedisModule } from '@lib/core/redis/redis.module';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { RequisitesLookupController } from './controllers/requisites-lookup.controller';
import { RequisitesLookupUseCase } from './use-cases/requisites-lookup.use-case';

/**
 * Реквизиты клиента по ИНН и БИК для формы конструктора
 * (`POST konstructor/requisites/lookup` и `.../bank`).
 *
 * Подключается только в `app.module.ts` конструктора: контроллер не должен
 * попасть в Swagger других приложений (ai/rules/app-api-surface.md).
 * DadataModule даёт клиента, PortalSessionModule guard сессии портала,
 * PortalAppSettingsModule флаг `requisites_lookup_enabled`.
 */
@Module({
    imports: [
        DadataModule,
        PortalSessionModule,
        PortalAppSettingsModule,
        RedisModule,
    ],
    controllers: [RequisitesLookupController],
    providers: [RequisitesLookupUseCase],
})
export class RequisitesLookupModule {}
