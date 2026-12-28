import { Module } from '@nestjs/common';
import { PBXModule } from '@/modules/pbx';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { QueueModule } from '@lib/queue';
import { DealsOrderProcessor } from './queue/deals-order.processor';
import {
    CompanyInfoService,
    DealContractPeriodService,
    DealGroupingService,
    DealMessageService,
    DealProblemsService,
    DealWarningsBbcodeFormatterService,
    UserInfoService,
} from './services';
import { SendDealsWarningsUseCase } from './usecases/send-deals-warnings.use-case';

/** Пятничная проверка сервисных сделок: пустые даты договора и дубли. */
@Module({
    imports: [PBXModule, QueueModule, PortalAppSettingsModule],
    providers: [
        DealProblemsService,
        DealGroupingService,
        DealContractPeriodService,
        DealMessageService,
        DealWarningsBbcodeFormatterService,
        CompanyInfoService,
        UserInfoService,
        SendDealsWarningsUseCase,
        DealsOrderProcessor,
    ],
})
export class DealsOrderModule {}
