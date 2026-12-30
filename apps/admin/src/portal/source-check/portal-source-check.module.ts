import { Module } from '@nestjs/common';
import { PortalBuilderModule } from '@lib/portal-lib/builder';
import { PortalStoreModule } from '@lib/portal-lib/store/portal-store.module';
import { PortalSourceCheckController } from './portal-source-check.controller';
import { PortalSourceCheckService } from './portal-source-check.service';

/** Сверка карт портала перед уходом со слепка Laravel — только apps/admin. */
@Module({
    imports: [PortalStoreModule, PortalBuilderModule],
    controllers: [PortalSourceCheckController],
    providers: [PortalSourceCheckService],
})
export class PortalSourceCheckModule {}
