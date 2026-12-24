import { Module } from '@nestjs/common';
import { ProviderModule } from '@lib/portal-lib/konstructor/provider';
import { PBXModule } from '@lib/pbx';
import { AppCacheServiceModule } from '@lib/app-cache';
import { OnecManagerNamesService } from './services/onec-manager-names.service';
import { OnecCatalogService } from './services/onec-catalog.service';
import { OnecCatalogRepository } from './repositories/onec-catalog.repository';
import { OnecCatalogPrismaRepository } from './repositories/onec-catalog.prisma.repository';

/**
 * Справочники 1С и соответствия нашему каталогу. Без ручек
 * (ai/rules/app-api-surface.md): экраны — в админке, детализация счёта для
 * 1С — в onec-exchange.
 */
@Module({
    imports: [ProviderModule, PBXModule, AppCacheServiceModule],
    providers: [
        OnecCatalogService,
        OnecManagerNamesService,
        {
            provide: OnecCatalogRepository,
            useClass: OnecCatalogPrismaRepository,
        },
    ],
    exports: [OnecCatalogService],
})
export class OnecCatalogModule {}
