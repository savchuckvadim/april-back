import { Module } from '@nestjs/common';
import { PrismaModule } from '@/core/prisma/prisma.module';
import { MarketplaceCoreModule } from '@lib/marketplace-core';
import { PortalStoreModule } from '@lib/portal-lib/store/portal-store.module';
import { ClientDeletionController } from './controllers/client-deletion.controller';
import { PortalDeletionController } from './controllers/portal-deletion.controller';
import { ClientAccountsRepository } from './repositories/client-accounts.repository';
import { DeletionTargetRepository } from './repositories/deletion-target.repository';
import { LinkedRowsRepository } from './repositories/linked-rows.repository';
import { ClientDeletionService } from './services/client-deletion.service';
import { LinkedRowsService } from './services/linked-rows.service';
import { PortalDeletionService } from './services/portal-deletion.service';

/**
 * Удаление портала и клиента из админки — единственное место, где они
 * удаляются: в базе вместе с ними исчезают десятки таблиц, поэтому сначала
 * проверка, что запись пустая.
 */
@Module({
    imports: [PrismaModule, PortalStoreModule, MarketplaceCoreModule],
    controllers: [PortalDeletionController, ClientDeletionController],
    providers: [
        LinkedRowsRepository,
        ClientAccountsRepository,
        DeletionTargetRepository,
        LinkedRowsService,
        PortalDeletionService,
        ClientDeletionService,
    ],
})
export class DeletionAdminModule {}
