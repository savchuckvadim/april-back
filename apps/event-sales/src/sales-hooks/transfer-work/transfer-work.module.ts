import { Module, OnModuleInit } from '@nestjs/common';
import { SalesHookCoreModule } from '../core/sales-hook-core.module';
import { SalesHookRegistryService } from '../core/services/sales-hook-registry.service';
import { TransferWorkController } from './controllers/transfer-work.controller';
import { TransferWorkUseCase } from './use-cases/transfer-work.use-case';
import { UserNameResolver } from '../../shared/lead-request/user-name.resolver';
import { PbxPresentationSmartModule } from '@lib/portal-lib/pbx/pbx-presentation-smart';

/**
 * Хук 2.2 «передать работу»: маршруты /give и /take, логика — в use-case.
 * Смарт «Презентации» — для передачи запланированных презентаций.
 */
@Module({
    imports: [SalesHookCoreModule, PbxPresentationSmartModule],
    controllers: [TransferWorkController],
    providers: [
        TransferWorkUseCase,
        // Имена сотрудников для истории сделки (кэш на домен, AppCache @Global).
        UserNameResolver,
    ],
})
export class TransferWorkHookModule implements OnModuleInit {
    constructor(
        private readonly registry: SalesHookRegistryService,
        private readonly useCase: TransferWorkUseCase,
    ) {}

    onModuleInit(): void {
        this.registry.register(this.useCase);
    }
}
